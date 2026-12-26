import Job from '#models/job'
import JobMember from '#models/job_member'
import Organization from '#models/organization'
import Plan from '#models/plan'
import User from '#models/user'
import testUtils from '@adonisjs/core/services/test_utils'
import { test } from '@japa/runner'
import { randomUUID } from 'node:crypto'

function jobPayload(suffix: string, overrides: Record<string, unknown> = {}) {
  return {
    title: 'Développeur Full-Stack',
    slug: `job-${suffix.replace(/[^a-z0-9]/g, '')}`,
    description: 'Poste de test',
    location: null,
    city: null,
    country: null,
    employmentType: 'full_time',
    workplaceType: 'remote',
    experienceLevel: 'confirmé',
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    headcount: 1,
    status: 'draft',
    closingDate: null,
    ...overrides,
  }
}

async function setupOrganization(planSlug: string | null = 'pro') {
  const suffix = randomUUID()
  const plan = planSlug ? await Plan.findByOrFail('slug', planSlug) : null
  const organization = await Organization.create({
    name: `Organisation ${suffix}`,
    slug: `org-${suffix}`,
  })
  organization.planId = plan?.id ?? null
  organization.planExpiresAt = null
  await organization.save()

  const owner = await User.create({
    organizationId: organization.id,
    email: `owner-${suffix}@example.test`,
    password: 'Motdepasse2026!',
    role: 'owner',
    firstName: 'Owner',
    lastName: 'Test',
  })

  return { organization, owner, suffix }
}

async function createUser(
  organizationId: string,
  email: string,
  role = 'member',
  firstName = 'Membre',
  lastName = 'Test'
) {
  return User.create({
    organizationId,
    email,
    password: 'Motdepasse2026!',
    role,
    firstName,
    lastName,
  })
}

test.group('Postes - rôles de poste et publication', (group) => {
  group.each.setup(() => testUtils.db().withGlobalTransaction())

  test('un membre avec jobs.create crée un brouillon, devient responsable et ne peut pas publier', async ({
    client,
    assert,
  }) => {
    const { organization, suffix } = await setupOrganization()
    const member = await createUser(organization.id, `member-${suffix}@example.test`)

    const createResponse = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(member)
      .json(jobPayload(suffix, { status: 'published' }))

    createResponse.assertStatus(201)
    const created = createResponse.body() as {
      id: string
      status: string
      publishedAt: string | null
    }
    assert.equal(created.status, 'draft')
    assert.isNull(created.publishedAt)

    const jobRole = await JobMember.query()
      .where('job_id', created.id)
      .where('user_id', member.id)
      .preload('role')
      .firstOrFail()
    assert.equal(jobRole.role.systemKey, 'manager')

    // Le responsable de poste peut modifier l'offre, mais pas la publier.
    const updateDraft = await client
      .put(`/api/v1/dashboard/jobs/${created.id}`)
      .loginAs(member)
      .json({ title: 'Développeur Full-Stack senior', status: 'draft' })
    updateDraft.assertStatus(200)
    assert.equal((updateDraft.body() as { title: string }).title, 'Développeur Full-Stack senior')

    const updatePublish = await client
      .put(`/api/v1/dashboard/jobs/${created.id}`)
      .loginAs(member)
      .json({ status: 'published' })
    updatePublish.assertStatus(403)

    const publishResponse = await client
      .post(`/api/v1/dashboard/jobs/${created.id}/publish`)
      .loginAs(member)
    publishResponse.assertStatus(403)

    const refreshed = await Job.findOrFail(created.id)
    assert.equal(refreshed.status, 'draft')
    assert.isNull(refreshed.publishedAt)
  })

  test('un propriétaire crée un poste publié avec responsable, évaluateur et descriptions', async ({
    client,
    assert,
  }) => {
    const { organization, owner, suffix } = await setupOrganization()
    const manager = await createUser(organization.id, `manager-${suffix}@example.test`)
    const evaluator = await createUser(organization.id, `evaluator-${suffix}@example.test`)

    const createResponse = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(owner)
      .json(
        jobPayload(suffix, {
          status: 'published',
          team: [
            { userId: manager.id, role: 'manager', description: 'Pilote le recrutement' },
            { userId: evaluator.id, role: 'evaluator', description: 'Évalue les profils techniques' },
          ],
        })
      )

    createResponse.assertStatus(201)
    const created = createResponse.body() as {
      id: string
      status: string
      publishedAt: string | null
    }
    assert.equal(created.status, 'published')
    assert.isNotNull(created.publishedAt)

    const membersResponse = await client
      .get(`/api/v1/dashboard/jobs/${created.id}/members`)
      .loginAs(owner)
    membersResponse.assertStatus(200)
    const body = membersResponse.body() as {
      data: Array<{
        userId: string
        roleKey: string
        description: string | null
      }>
      roles: Array<{ key: string; permissions: string[] }>
    }
    const managerRow = body.data.find((row) => row.userId === manager.id)
    const evaluatorRow = body.data.find((row) => row.userId === evaluator.id)
    assert.exists(managerRow)
    assert.equal(managerRow!.roleKey, 'manager')
    assert.equal(managerRow!.description, 'Pilote le recrutement')
    assert.exists(evaluatorRow)
    assert.equal(evaluatorRow!.roleKey, 'evaluator')
    assert.equal(evaluatorRow!.description, 'Évalue les profils techniques')
    assert.equal(body.data.length, 2)

    const managerRole = body.roles.find((role) => role.key === 'manager')!
    assert.include(managerRole.permissions, 'jobs.update')
    assert.include(managerRole.permissions, 'forms.update')
    assert.notInclude(managerRole.permissions, 'jobs.publish')
  })

  test('refuse deux affectations pour le même membre à la création', async ({ client }) => {
    const { organization, owner, suffix } = await setupOrganization()
    const member = await createUser(organization.id, `duplicate-${suffix}@example.test`)

    const response = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(owner)
      .json(
        jobPayload(suffix, {
          team: [
            { userId: member.id, role: 'manager' },
            { userId: member.id, role: 'evaluator' },
          ],
        })
      )
    response.assertStatus(422)
  })

  test('refuse deux responsables dans l’équipe initiale', async ({ client }) => {
    const { organization, owner, suffix } = await setupOrganization()
    const first = await createUser(organization.id, `first-manager-${suffix}@example.test`)
    const second = await createUser(organization.id, `second-manager-${suffix}@example.test`)

    const response = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(owner)
      .json(
        jobPayload(suffix, {
          team: [
            { userId: first.id, role: 'manager' },
            { userId: second.id, role: 'manager' },
          ],
        })
      )
    response.assertStatus(422)
  })

  test('un responsable de poste gère les évaluateurs, pas le responsable', async ({
    client,
    assert,
  }) => {
    const { organization, owner, suffix } = await setupOrganization()
    const jobManager = await createUser(organization.id, `job-manager-${suffix}@example.test`)
    const evaluator = await createUser(organization.id, `job-evaluator-${suffix}@example.test`)
    const otherMember = await createUser(organization.id, `other-${suffix}@example.test`)

    const createResponse = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(owner)
      .json(
        jobPayload(suffix, {
          team: [{ userId: jobManager.id, role: 'manager' }],
        })
      )
    createResponse.assertStatus(201)
    const jobId = (createResponse.body() as { id: string }).id

    const assignEvaluator = await client
      .put(`/api/v1/dashboard/jobs/${jobId}/members/${evaluator.id}`)
      .loginAs(jobManager)
      .json({ role: 'evaluator', description: 'Revue technique' })
    assignEvaluator.assertStatus(200)

    const stored = await JobMember.query()
      .where('job_id', jobId)
      .where('user_id', evaluator.id)
      .firstOrFail()
    assert.equal(stored.description, 'Revue technique')

    const assignManager = await client
      .put(`/api/v1/dashboard/jobs/${jobId}/members/${otherMember.id}`)
      .loginAs(jobManager)
      .json({ role: 'manager' })
    assignManager.assertStatus(403)

    const removeManager = await client
      .delete(`/api/v1/dashboard/jobs/${jobId}/members/${jobManager.id}`)
      .loginAs(jobManager)
    removeManager.assertStatus(403)

    const removeEvaluator = await client
      .delete(`/api/v1/dashboard/jobs/${jobId}/members/${evaluator.id}`)
      .loginAs(jobManager)
    removeEvaluator.assertStatus(200)
  })

  test('un gestionnaire d’organisation réassigne le responsable du poste', async ({
    client,
    assert,
  }) => {
    const { organization, owner, suffix } = await setupOrganization()
    const firstManager = await createUser(organization.id, `first-${suffix}@example.test`)
    const secondManager = await createUser(organization.id, `second-${suffix}@example.test`)

    const createResponse = await client
      .post('/api/v1/dashboard/jobs')
      .loginAs(owner)
      .json(
        jobPayload(suffix, {
          team: [{ userId: firstManager.id, role: 'manager' }],
        })
      )
    createResponse.assertStatus(201)
    const jobId = (createResponse.body() as { id: string }).id

    const reassign = await client
      .put(`/api/v1/dashboard/jobs/${jobId}/members/${secondManager.id}`)
      .loginAs(owner)
      .json({ role: 'manager', description: 'Nouveau responsable' })
    reassign.assertStatus(200)

    const members = await JobMember.query()
      .where('job_id', jobId)
      .preload('role')
      .orderBy('created_at', 'asc')
    const firstRow = members.find((row) => row.userId === firstManager.id)!
    const secondRow = members.find((row) => row.userId === secondManager.id)!
    assert.equal(firstRow.role.systemKey, 'evaluator')
    assert.equal(secondRow.role.systemKey, 'manager')
    assert.equal(secondRow.description, 'Nouveau responsable')
  })
})
