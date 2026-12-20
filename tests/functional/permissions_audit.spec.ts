import Organization from '#models/organization'
import db from '@adonisjs/lucid/services/db'
import OrganizationRole from '#models/organization_role'
import Plan from '#models/plan'
import TeamInvitation from '#models/team_invitation'
import User from '#models/user'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import { QueueManager } from '@adonisjs/queue'
import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'

async function setupOrg(planSlug: string | null, role = 'owner') {
  const suffix = randomUUID()
  const plan = planSlug ? await Plan.findByOrFail('slug', planSlug) : null
  const organization = await Organization.create({
    name: `Organisation ${suffix}`,
    slug: `org-${suffix}`,
  })
  organization.planId = plan?.id ?? null
  organization.planExpiresAt = null
  await organization.save()

  const user = await User.create({
    organizationId: organization.id,
    email: `user-${suffix}@example.test`,
    password: 'old-password',
    role,
    firstName: 'Owner',
    lastName: 'Test',
  })

  return { organization, user, plan }
}

async function createRole(
  client: any,
  owner: User,
  input: { name: string; description?: string | null; permissions: string[] }
) {
  const response = await client
    .post('/api/v1/settings/roles')
    .loginAs(owner)
    .json(input)
  response.assertStatus(201)
  return (response.body() as { data: { id: string; name: string; permissions: string[] } }).data
}

function errorBody(response: { body(): unknown }): {
  error: string
  code?: string
  feature?: string
  usage?: { members: number; pendingInvitations: number }
} {
  const body = response.body()
  if (body === null || typeof body !== 'object' || !('error' in body)) {
    throw new Error(`Réponse sans champ error : ${JSON.stringify(body)}`)
  }
  return body as { error: string; code?: string; feature?: string; usage?: any }
}

test.group('Permissions personnalisées et audit', (group) => {
  group.each.setup(async () => {
    const rollback = await testUtils.db().withGlobalTransaction()
    await limiter.clear(['memory'])
    QueueManager.fake()
    return rollback
  })

  group.each.teardown(() => {
    QueueManager.restore()
  })

  test('réserve les rôles personnalisés à Pro+ et ouvre le journal d’audit à Plus+', async ({
    client,
    assert,
  }) => {
    const plus = await setupOrg('plus')
    const pro = await setupOrg('pro')
    const none = await setupOrg(null)

    const plusRoles = await client.get('/api/v1/settings/roles').loginAs(plus.user)
    plusRoles.assertStatus(402)
    assert.equal(errorBody(plusRoles).code, 'plan_feature_required')
    assert.equal(errorBody(plusRoles).feature, 'permissions')

    const plusCreate = await client
      .post('/api/v1/settings/roles')
      .loginAs(plus.user)
      .json({ name: 'Lecteur', permissions: ['jobs.read'] })
    plusCreate.assertStatus(402)

    const plusAudit = await client.get('/api/v1/settings/audit-logs').loginAs(plus.user)
    plusAudit.assertStatus(200)
    assert.deepEqual((plusAudit.body() as { data: unknown[] }).data, [])

    const noneRoles = await client.get('/api/v1/settings/roles').loginAs(none.user)
    noneRoles.assertStatus(402)
    const noneAudit = await client.get('/api/v1/settings/audit-logs').loginAs(none.user)
    noneAudit.assertStatus(402)
    assert.equal(errorBody(noneAudit).feature, 'audit')

    const proRoles = await client.get('/api/v1/settings/roles').loginAs(pro.user)
    proRoles.assertStatus(200)
    const body = proRoles.body() as {
      data: unknown[]
      builtIn: Array<{ value: string; permissions: string[] }>
      permissions: ReadonlyArray<{ key: string; label: string; category: string }>
    }
    assert.deepEqual(body.data, [])
    assert.equal(body.builtIn.length, 5)
    assert.equal(body.builtIn[0]!.value, 'owner')
    const owner = body.builtIn.find((role) => role.value === 'owner')!
    assert.include(owner.permissions, 'team.invite')
    const catalogKeys = body.permissions.map((permission) => permission.key)
    assert.include(catalogKeys, 'jobs.read')
    assert.include(catalogKeys, 'settings.org')
    assert.include(catalogKeys, 'team.invite')
  })

  test('CRUD des rôles : unicité, validation, usage et suppression protégée', async ({
    client,
    assert,
  }) => {
    const { organization, user: owner } = await setupOrg('pro')

    const invalid = await client
      .post('/api/v1/settings/roles')
      .loginAs(owner)
      .json({ name: 'X', permissions: ['not.a.permission'] })
    invalid.assertStatus(422)

    const emptyPermissions = await client
      .post('/api/v1/settings/roles')
      .loginAs(owner)
      .json({ name: 'Vide', permissions: [] })
    emptyPermissions.assertStatus(422)

    const role = await createRole(client, owner, {
      name: 'Chargé de recrutement',
      description: 'Suit les candidatures',
      permissions: ['jobs.read', 'applications.read'],
    })
    assert.equal(role.name, 'Chargé de recrutement')
    assert.deepEqual(role.permissions, ['jobs.read', 'applications.read'])

    const duplicate = await client
      .post('/api/v1/settings/roles')
      .loginAs(owner)
      .json({ name: '  chargé DE recrutement ', permissions: ['jobs.read'] })
    duplicate.assertStatus(409)

    const listAfterCreate = await client.get('/api/v1/settings/roles').loginAs(owner)
    const createdList = listAfterCreate.body() as {
      data: Array<{
        id: string
        usage: { members: number; pendingInvitations: number }
      }>
    }
    assert.equal(createdList.data.length, 1)
    assert.deepEqual(createdList.data[0]!.usage, { members: 0, pendingInvitations: 0 })

    const updated = await client
      .put(`/api/v1/settings/roles/${role.id}`)
      .loginAs(owner)
      .json({ name: 'Lecteur postes', description: null, permissions: ['jobs.read'] })
    updated.assertStatus(200)
    const updatedBody = updated.body() as {
      data: { name: string; description: string | null; permissions: string[] }
    }
    assert.equal(updatedBody.data.name, 'Lecteur postes')
    assert.isNull(updatedBody.data.description)
    assert.deepEqual(updatedBody.data.permissions, ['jobs.read'])

    const invitation = await client
      .post('/api/v1/dashboard/team/invitations')
      .loginAs(owner)
      .json({ email: 'custom-invite@example.test', role: `custom:${role.id}` })
    invitation.assertStatus(201)
    const invitationBody = invitation.body() as {
      data: { id: string; role: string; roleLabel: string }
    }
    assert.equal(invitationBody.data.role, `custom:${role.id}`)
    assert.equal(invitationBody.data.roleLabel, 'Lecteur postes')

    const listWithUsage = await client.get('/api/v1/settings/roles').loginAs(owner)
    const usageBody = listWithUsage.body() as {
      data: Array<{ usage: { members: number; pendingInvitations: number } }>
    }
    assert.deepEqual(usageBody.data[0]!.usage, { members: 0, pendingInvitations: 1 })

    const inUse = await client
      .delete(`/api/v1/settings/roles/${role.id}`)
      .loginAs(owner)
    inUse.assertStatus(409)
    assert.equal(errorBody(inUse).code, 'role_in_use')
    assert.deepEqual(errorBody(inUse).usage, { members: 0, pendingInvitations: 1 })

    const cancel = await client
      .post(`/api/v1/dashboard/team/invitations/${invitationBody.data.id}/cancel`)
      .loginAs(owner)
    cancel.assertStatus(200)

    const member = await User.create({
      organizationId: organization.id,
      email: 'custom-member@example.test',
      password: 'old-password',
      role: `custom:${role.id}`,
      firstName: 'Membre',
      lastName: 'Custom',
    })

    const inUseByMember = await client
      .delete(`/api/v1/settings/roles/${role.id}`)
      .loginAs(owner)
    inUseByMember.assertStatus(409)
    assert.deepEqual(errorBody(inUseByMember).usage, { members: 1, pendingInvitations: 0 })

    member.role = 'recruiter'
    await member.save()

    const deleted = await client.delete(`/api/v1/settings/roles/${role.id}`).loginAs(owner)
    deleted.assertStatus(200)
    assert.isNull(await OrganizationRole.find(role.id))

    const listAfterDelete = await client.get('/api/v1/settings/roles').loginAs(owner)
    assert.deepEqual((listAfterDelete.body() as { data: unknown[] }).data, [])

    const audit = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(owner)
      .qs({ limit: 50 })
    audit.assertStatus(200)
    const actions = (audit.body() as { data: Array<{ action: string }> }).data.map(
      (log) => log.action
    )
    assert.includeMembers(actions, [
      'role.created',
      'role.updated',
      'role.deleted',
      'team.invitation.created',
      'team.invitation.cancelled',
    ])
    assert.notInclude(actions, 'role.created.failed')
  })

  test('un rôle personnalisé applique réellement ses permissions (RBAC dynamique)', async ({
    client,
    assert,
  }) => {
    const { organization, user: owner } = await setupOrg('pro')
    const role = await createRole(client, owner, {
      name: 'Lecteur',
      permissions: ['jobs.read'],
    })

    const member = await User.create({
      organizationId: organization.id,
      email: 'reader@example.test',
      password: 'old-password',
      role: `custom:${role.id}`,
      firstName: 'Lecteur',
      lastName: 'Test',
    })

    const jobsRead = await client.get('/api/v1/dashboard/jobs').loginAs(member)
    jobsRead.assertStatus(200)

    const jobsCreate = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(member)
      .json({ title: 'Interdit', slug: `interdit-${randomUUID()}` })
    jobsCreate.assertStatus(403)

    const rolesDenied = await client.get('/api/v1/settings/roles').loginAs(member)
    rolesDenied.assertStatus(403)

    const grant = await client
      .put(`/api/v1/settings/roles/${role.id}`)
      .loginAs(owner)
      .json({
        name: 'Lecteur',
        permissions: ['jobs.read', 'settings.org', 'team.invite'],
      })
    grant.assertStatus(200)

    const rolesAllowed = await client.get('/api/v1/settings/roles').loginAs(member)
    rolesAllowed.assertStatus(200)

    const auditAllowed = await client.get('/api/v1/settings/audit-logs').loginAs(member)
    auditAllowed.assertStatus(200)

    const invite = await client
      .post('/api/v1/dashboard/team/invitations')
      .loginAs(member)
      .json({ email: 'invited-by-custom@example.test', role: 'recruiter' })
    invite.assertStatus(201)

    // Tenant B ne peut pas exploiter le rôle personnalisé du tenant A.
    const tenantB = await setupOrg('pro', 'owner')
    const crossTenantRole = await createRole(client, owner, {
      name: 'Scope A',
      permissions: ['settings.org'],
    })
    const memberB = await User.create({
      organizationId: tenantB.organization.id,
      email: 'tenant-b@example.test',
      password: 'old-password',
      role: `custom:${crossTenantRole.id}`,
      firstName: 'Tenant',
      lastName: 'B',
    })
    const crossRoles = await client.get('/api/v1/settings/roles').loginAs(memberB)
    crossRoles.assertStatus(403)

    const scopedDeleteB = await client
      .delete(`/api/v1/settings/roles/${crossTenantRole.id}`)
      .loginAs(tenantB.user)
    scopedDeleteB.assertStatus(404)
    assert.exists(await OrganizationRole.find(crossTenantRole.id))
  })

  test('invitations et changement de rôle membre avec rôle personnalisé', async ({
    client,
    assert,
  }) => {
    const { organization, user: owner } = await setupOrg('pro')
    const role = await createRole(client, owner, {
      name: 'Chargé de recrutement',
      permissions: ['jobs.read', 'applications.read'],
    })

    const ownerOnly = await client
      .post('/api/v1/dashboard/team/invitations')
      .loginAs(owner)
      .json({ email: 'owner-role@example.test', role: 'owner' })
    ownerOnly.assertStatus(422)

    const unknownRole = await client
      .post('/api/v1/dashboard/team/invitations')
      .loginAs(owner)
      .json({ email: 'unknown-role@example.test', role: `custom:${randomUUID()}` })
    unknownRole.assertStatus(422)

    const plus = await setupOrg('plus')
    const plusCustomRole = await client
      .post('/api/v1/dashboard/team/invitations')
      .loginAs(plus.user)
      .json({ email: 'plus-custom@example.test', role: `custom:${role.id}` })
    plusCustomRole.assertStatus(422)

    const member = await User.create({
      organizationId: organization.id,
      email: 'to-promote@example.test',
      password: 'old-password',
      role: 'recruiter',
      firstName: 'À',
      lastName: 'Promouvoir',
    })
    const secondOwner = await User.create({
      organizationId: organization.id,
      email: 'second-owner@example.test',
      password: 'old-password',
      role: 'owner',
      firstName: 'Second',
      lastName: 'Owner',
    })
    const admin = await User.create({
      organizationId: organization.id,
      email: 'admin@example.test',
      password: 'old-password',
      role: 'admin',
      firstName: 'Admin',
      lastName: 'Test',
    })

    const forbiddenAdmin = await client
      .put(`/api/v1/dashboard/team/members/${member.id}/role`)
      .loginAs(admin)
      .json({ role: 'interviewer' })
    forbiddenAdmin.assertStatus(403)

    const self = await client
      .put(`/api/v1/dashboard/team/members/${owner.id}/role`)
      .loginAs(owner)
      .json({ role: 'admin' })
    self.assertStatus(422)

    const ownerTarget = await client
      .put(`/api/v1/dashboard/team/members/${secondOwner.id}/role`)
      .loginAs(owner)
      .json({ role: 'admin' })
    ownerTarget.assertStatus(403)

    const assignOwner = await client
      .put(`/api/v1/dashboard/team/members/${member.id}/role`)
      .loginAs(owner)
      .json({ role: 'owner' })
    assignOwner.assertStatus(422)

    const extra = await client
      .put(`/api/v1/dashboard/team/members/${member.id}/role`)
      .loginAs(owner)
      .json({ role: 'admin', unexpected: true } as unknown as { role: string })
    extra.assertStatus(422)

    const updated = await client
      .put(`/api/v1/dashboard/team/members/${member.id}/role`)
      .loginAs(owner)
      .json({ role: `custom:${role.id}` })
    updated.assertStatus(200)
    const updatedBody = updated.body() as { data: { role: string; roleLabel: string } }
    assert.equal(updatedBody.data.role, `custom:${role.id}`)
    assert.equal(updatedBody.data.roleLabel, 'Chargé de recrutement')
    await member.refresh()
    assert.equal(member.role, `custom:${role.id}`)

    const members = await client.get('/api/v1/dashboard/team/members').loginAs(owner)
    members.assertStatus(200)
    const membersBody = members.body() as {
      data: Array<{ id: string; role: string; roleLabel?: string }>
    }
    const updatedMember = membersBody.data.find((item) => item.id === member.id)
    assert.equal(updatedMember?.roleLabel, 'Chargé de recrutement')
    const ownerMember = membersBody.data.find((item) => item.id === owner.id)
    assert.equal(ownerMember?.roleLabel, 'Propriétaire')

    const logs = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(owner)
      .qs({ action: 'team.member.role_updated' })
    logs.assertStatus(200)
    const logsBody = logs.body() as {
      data: Array<{ action: string; resourceId: string; metadata: Record<string, unknown> }>
      meta: { total: number; actions: string[] }
    }
    assert.equal(logsBody.meta.total, 1)
    assert.equal(logsBody.data[0]!.resourceId, member.id)
    assert.equal(logsBody.data[0]!.metadata.previousRole, 'recruiter')
    assert.equal(logsBody.data[0]!.metadata.role, `custom:${role.id}`)
    assert.include(logsBody.meta.actions, 'team.member.role_updated')
  })

  test('journal d’audit : filtres, recherche, pagination, isolation et accès owner', async ({
    client,
    assert,
  }) => {
    const tenantA = await setupOrg('pro')
    const tenantB = await setupOrg('pro')

    await createRole(client, tenantA.user, {
      name: 'Rôle alpha',
      permissions: ['jobs.read'],
    })
    await createRole(client, tenantA.user, {
      name: 'Rôle bêta',
      permissions: ['applications.read'],
    })
    await createRole(client, tenantB.user, {
      name: 'Rôle secret B',
      permissions: ['jobs.read'],
    })

    const recruiterA = await User.create({
      organizationId: tenantA.organization.id,
      email: 'recruiter-a@example.test',
      password: 'old-password',
      role: 'recruiter',
      firstName: 'Recruteur',
      lastName: 'A',
    })
    const forbidden = await client.get('/api/v1/settings/audit-logs').loginAs(recruiterA)
    forbidden.assertStatus(403)

    const allA = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantA.user)
      .qs({ limit: 50 })
    allA.assertStatus(200)
    const allBody = allA.body() as {
      data: Array<{ id: string; action: string; actorEmail: string; description: string }>
      meta: { total: number; perPage: number; currentPage: number; lastPage: number; actions: string[] }
    }
    assert.equal(allBody.meta.total, 2)
    assert.equal(allBody.data.length, 2)
    assert.isFalse(JSON.stringify(allBody).includes('Rôle secret B'))
    assert.equal(allBody.data[0]!.actorEmail, tenantA.user.email)
    assert.equal(allBody.data[0]!.action, 'role.created')
    assert.deepEqual(allBody.meta.actions, ['role.created'])
    assert.isString(allBody.data[0]!.description)

    const paged = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantA.user)
      .qs({ limit: 1, page: 2 })
    paged.assertStatus(200)
    const pagedBody = paged.body() as {
      data: Array<{ description: string }>
      meta: { total: number; currentPage: number; lastPage: number; perPage: number }
    }
    assert.equal(pagedBody.data.length, 1)
    assert.equal(pagedBody.meta.currentPage, 2)
    assert.equal(pagedBody.meta.lastPage, 2)
    assert.equal(pagedBody.meta.total, 2)

    const searched = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantA.user)
      .qs({ search: 'alpha' })
    searched.assertStatus(200)
    const searchedBody = searched.body() as { data: Array<{ description: string }>; meta: { total: number } }
    assert.equal(searchedBody.meta.total, 1)
    assert.include(searchedBody.data[0]!.description, 'Rôle alpha')

    const percentSearch = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantA.user)
      .qs({ search: '%' })
    percentSearch.assertStatus(200)
    assert.equal((percentSearch.body() as { meta: { total: number } }).meta.total, 0)

    const filtered = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantA.user)
      .qs({ action: 'role.updated' })
    filtered.assertStatus(200)
    assert.equal((filtered.body() as { meta: { total: number } }).meta.total, 0)

    const tenantBLogs = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantB.user)
      .qs({ limit: 50 })
    tenantBLogs.assertStatus(200)
    const tenantBBody = tenantBLogs.body() as { data: Array<{ description: string }> }
    assert.equal(tenantBBody.data.length, 1)
    assert.include(tenantBBody.data[0]!.description, 'Rôle secret B')

    const invalidPage = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(tenantA.user)
      .qs({ page: 0 })
    invalidPage.assertStatus(422)

    const totalRows = (await db.from('audit_logs').count('* as total').first()) as { total: string }
    const tenantARows = (await db
      .from('audit_logs')
      .where('organization_id', tenantA.organization.id)
      .count('* as total')
      .first()) as { total: string }
    assert.equal(Number(totalRows.total), 3)
    assert.equal(Number(tenantARows.total), 2)
  })

  test('les actions d’équipe, d’organisation et de facturation sont auditées', async ({
    client,
    assert,
  }) => {
    const { organization, user: owner } = await setupOrg('pro')

    const invite = await client
      .post('/api/v1/dashboard/team/invitations')
      .loginAs(owner)
      .json({ email: 'audit-invite@example.test', role: 'recruiter' })
    invite.assertStatus(201)

    const updated = await client
      .put('/api/v1/account/organization')
      .loginAs(owner)
      .json({ name: 'Organisation renommée' })
    updated.assertStatus(200)

    const password = await client
      .put('/api/v1/account/password')
      .loginAs(owner)
      .json({
        currentPassword: 'old-password',
        password: 'new-password',
        passwordConfirmation: 'new-password',
      })
    password.assertStatus(200)

    const logs = await client
      .get('/api/v1/settings/audit-logs')
      .loginAs(owner)
      .qs({ limit: 50 })
    logs.assertStatus(200)
    const body = logs.body() as { data: Array<{ action: string; metadata: Record<string, unknown> }> }
    const actions = body.data.map((log) => log.action)
    assert.includeMembers(actions, [
      'team.invitation.created',
      'organization.updated',
      'account.password_changed',
    ])
    const orgLog = body.data.find((log) => log.action === 'organization.updated')!
    assert.deepEqual(orgLog.metadata.fields, ['name'])
    assert.exists(await TeamInvitation.query().where('organization_id', organization.id).first())
  })
})
