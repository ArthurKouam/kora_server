import JobMember from '#models/job_member'
import JobMemberService from '#services/job_member_service'
import AuditLogService from '#services/audit_log_service'
import AccessScope from '#services/access_scope'
import { isUuid } from '#services/authorization'
import type { HttpContext } from '@adonisjs/core/http'

function hasOnlyKeys(value: unknown, allowed: string[]): boolean {
  if (value === undefined || value === null) return true
  if (typeof value !== 'object' || Array.isArray(value)) return false
  return Object.keys(value).every((key) => allowed.includes(key))
}

function parseDescription(
  value: unknown
): { ok: true; value: string | null | undefined } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: undefined }
  if (value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: 'A valid description is required' }
  const trimmed = value.trim()
  if (trimmed.length > 255) {
    return { ok: false, error: 'La description ne peut pas dépasser 255 caractères.' }
  }
  return { ok: true, value: trimmed || null }
}

export default class JobMembersController {
  async index({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const job = await AccessScope.scopedJob(user, String(params.id), 'jobs.read')
    if (!job) return response.notFound({ error: 'Job not found' })

    const [members, roles] = await Promise.all([
      JobMemberService.listForJob(user.organizationId, job.id),
      JobMemberService.roles(user.organizationId),
    ])
    return response.ok({
      data: members,
      roles: roles.map((role) => ({
        id: role.id,
        key: role.key,
        name: role.name,
        label: role.name,
        description: role.description,
        permissions: role.permissions,
      })),
    })
  }

  async upsert({ auth, params, request, response, serialize }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    if (!hasOnlyKeys(request.body(), ['userId', 'role', 'roleId', 'roleKey', 'description'])) {
      return response.unprocessableEntity({ error: 'Unexpected member fields' })
    }

    const job = await JobMemberService.scopedJob(user.organizationId, String(params.id))
    if (!job) return response.notFound({ error: 'Job not found' })

    const jobManager = await JobMemberService.canManageMembers(user, job.id)
    if (!jobManager.allowed) {
      return response.forbidden({ error: 'Insufficient permissions' })
    }

    const body = request.body() as {
      userId?: unknown
      role?: unknown
      roleId?: unknown
      roleKey?: unknown
      description?: unknown
    }
    const description = parseDescription(body.description)
    if (!description.ok) {
      return response.unprocessableEntity({ error: description.error })
    }
    const userId = String(params.userId ?? body.userId ?? '')
    if (!isUuid(userId)) {
      return response.unprocessableEntity({ error: 'A valid userId is required' })
    }
    const target = await JobMemberService.scopedUser(user.organizationId, userId)
    if (!target) {
      return response.unprocessableEntity({ error: 'User is not a member of this organization' })
    }

    const resolved = await JobMemberService.resolveRole(user.organizationId, {
      role: body.role,
      roleId: body.roleId,
      roleKey: body.roleKey,
    })
    if (!resolved) {
      return response.unprocessableEntity({ error: 'Invalid job role' })
    }

    const organizationManager = await JobMemberService.isOrganizationManager(user)
    if (!organizationManager && resolved.key !== 'evaluator') {
      return response.forbidden({
        error: 'Un responsable de poste ne peut attribuer que le rôle Évaluateur.',
      })
    }

    const existing = await JobMemberService.findForJob(user.organizationId, job.id, target.id)
    const existingRole = existing
      ? await JobMemberService.jobRoleFor(target, job.id)
      : null
    if (existing && !organizationManager) {
      if (existingRole?.systemKey !== 'evaluator') {
        return response.forbidden({
          error: 'Un responsable de poste ne peut pas modifier le responsable du poste.',
        })
      }
    }

    // Un poste a un seul responsable : nommer un nouveau responsable rétrograde
    // l'ancien en évaluateur, et on ne peut pas rétrograder le dernier.
    const jobRoles = await JobMemberService.ensureJobRoles(user.organizationId)
    const managerRole = jobRoles.get('manager')!
    const evaluatorRole = jobRoles.get('evaluator')!
    if (existingRole?.systemKey === 'manager' && resolved.key !== 'manager') {
      const otherManagers = await JobMember.query()
        .where('organization_id', user.organizationId)
        .where('job_id', job.id)
        .where('role_id', managerRole.id)
        .whereNot('user_id', target.id)
      if (otherManagers.length === 0) {
        return response.unprocessableEntity({
          error: 'Un poste doit conserver au moins un responsable.',
        })
      }
    }
    if (resolved.key === 'manager') {
      await JobMember.query()
        .where('organization_id', user.organizationId)
        .where('job_id', job.id)
        .where('role_id', managerRole.id)
        .whereNot('user_id', target.id)
        .update({ role_id: evaluatorRole.id })
    }

    let member: JobMember
    if (existing) {
      existing.roleId = resolved.role.id
      if (description.value !== undefined) {
        existing.description = description.value
      }
      await existing.save()
      member = existing
    } else {
      member = await JobMember.create({
        organizationId: user.organizationId,
        jobId: job.id,
        userId: target.id,
        roleId: resolved.role.id,
        description: description.value ?? null,
      })
    }

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'job.member.assigned',
      resourceType: 'job_member',
      resourceId: member.id,
      description: `${target.email} : rôle ${resolved.role.name} sur « ${job.title} »`,
      metadata: { jobId: job.id, userId: target.id, role: resolved.key },
      request,
    })

    const rows = await JobMemberService.listForJob(user.organizationId, job.id)
    const row = rows.find((item) => item.userId === target.id)!
    return response.ok(await serialize(row))
  }

  async destroy({ auth, params, response, request }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const job = await JobMemberService.scopedJob(user.organizationId, String(params.id))
    if (!job) return response.notFound({ error: 'Job not found' })

    const userId = String(params.userId)
    if (!isUuid(userId)) return response.notFound({ error: 'Job member not found' })
    const member = await JobMemberService.findForJob(user.organizationId, job.id, userId)
    if (!member) return response.notFound({ error: 'Job member not found' })

    const management = await JobMemberService.canManageMembers(user, job.id)
    if (!management.allowed) {
      return response.forbidden({ error: 'Insufficient permissions' })
    }
    const organizationManager = await JobMemberService.isOrganizationManager(user)
    if (!organizationManager) {
      const targetRole = await JobMemberService.jobRoleFor(
        { id: userId, organizationId: user.organizationId },
        job.id
      )
      if (targetRole?.systemKey !== 'evaluator') {
        return response.forbidden({
          error: 'Un responsable de poste ne peut retirer que les évaluateurs.',
        })
      }
    }
    const targetRole = await JobMemberService.jobRoleFor(
      { id: userId, organizationId: user.organizationId },
      job.id
    )
    if (targetRole?.systemKey === 'manager') {
      const jobRoles = await JobMemberService.ensureJobRoles(user.organizationId)
      const managerRole = jobRoles.get('manager')!
      const otherManagers = await JobMember.query()
        .where('organization_id', user.organizationId)
        .where('job_id', job.id)
        .where('role_id', managerRole.id)
        .whereNot('user_id', userId)
      if (otherManagers.length === 0) {
        return response.unprocessableEntity({
          error: 'Un poste doit conserver au moins un responsable.',
        })
      }
    }

    await member.delete()
    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'job.member.removed',
      resourceType: 'job_member',
      resourceId: member.id,
      description: `Membre retiré du poste « ${job.title} »`,
      metadata: { jobId: job.id, userId },
      request,
    })
    return response.ok({ deleted: true, userId })
  }
}
