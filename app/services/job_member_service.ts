import Job from '#models/job'
import JobMember from '#models/job_member'
import OrganizationRole from '#models/organization_role'
import User from '#models/user'
import {
  JOB_ROLE_DEFINITIONS,
  JOB_ROLES,
  JOB_ROLE_LABELS,
  JOB_ROLE_PERMISSIONS,
  JobRole,
  Permission,
  can,
  isUuid,
  jobRoleFor,
  normalizePermissionList,
} from '#services/authorization'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

type SqlError = Error & { code?: string }

export interface JobRoleRow {
  id: string
  key: JobRole
  name: string
  description: string | null
  permissions: Permission[]
}

export interface JobMemberRow {
  id: string
  userId: string
  roleId: string
  roleKey: string | null
  roleName: string
  description: string | null
  user: {
    id: string
    firstName: string | null
    lastName: string | null
    email: string
    role: string
  }
}

export default class JobMemberService {
  /** Crée (ou remet à jour) les rôles de poste prédéfinis de l'organisation. */
  static async ensureJobRoles(
    organizationId: string,
    client?: TransactionClientContract
  ): Promise<Map<JobRole, OrganizationRole>> {
    const existing = await OrganizationRole.query({ client })
      .where('organization_id', organizationId)
      .where('scope', 'job')
      .whereIn('system_key', [...JOB_ROLES])

    const byKey = new Map<JobRole, OrganizationRole>()
    for (const role of existing) {
      if (role.systemKey && JOB_ROLES.includes(role.systemKey as JobRole)) {
        byKey.set(role.systemKey as JobRole, role)
      }
    }

    for (const key of JOB_ROLES) {
      const definitions = JOB_ROLE_DEFINITIONS[key]
      const expectedPermissions = JOB_ROLE_PERMISSIONS[key]
      const current = byKey.get(key)

      if (current) {
        const normalized = normalizePermissionList(current.permissions)
        const samePermissions =
          normalized.length === expectedPermissions.length &&
          normalized.every((permission, index) => permission === expectedPermissions[index])
        if (
          current.name !== definitions.name ||
          current.description !== definitions.description ||
          current.scope !== 'job' ||
          !samePermissions
        ) {
          current.name = definitions.name
          current.description = definitions.description
          current.scope = 'job'
          current.permissions = JSON.stringify(expectedPermissions)
          await current.save()
        }
        continue
      }

      try {
        const created = await OrganizationRole.create(
          {
            organizationId,
            createdByUserId: null,
            name: definitions.name,
            description: definitions.description,
            permissions: JSON.stringify(expectedPermissions),
            scope: 'job',
            systemKey: key,
          },
          { client }
        )
        byKey.set(key, created)
      } catch (error) {
        if ((error as SqlError).code !== '23505') throw error
        const raced = await OrganizationRole.query({ client })
          .where('organization_id', organizationId)
          .where('scope', 'job')
          .where('system_key', key)
          .firstOrFail()
        byKey.set(key, raced)
      }
    }

    return byKey
  }

  static async roles(organizationId: string): Promise<JobRoleRow[]> {
    const roles = await this.ensureJobRoles(organizationId)
    return JOB_ROLES.map((key) => {
      const row = roles.get(key)!
      return {
        id: row.id,
        key,
        name: row.name,
        description: row.description,
        permissions: normalizePermissionList(row.permissions),
      }
    })
  }

  static async resolveRole(
    organizationId: string,
    input: { role?: unknown; roleId?: unknown; roleKey?: unknown }
  ): Promise<{ role: OrganizationRole; key: JobRole } | null> {
    const roles = await this.ensureJobRoles(organizationId)
    const byKey = new Map(Array.from(roles.entries()).map(([key, role]) => [role.id, key]))

    const raw = input.roleId ?? input.role ?? input.roleKey
    if (typeof raw !== 'string' || raw.trim() === '') return null
    const value = raw.trim()

    if (JOB_ROLES.includes(value as JobRole)) {
      const role = roles.get(value as JobRole)!
      return { role, key: value as JobRole }
    }

    if (isUuid(value) && byKey.has(value)) {
      const key = byKey.get(value)!
      return { role: roles.get(key)!, key }
    }

    const row = await OrganizationRole.query()
      .where('id', value)
      .where('organization_id', organizationId)
      .where('scope', 'job')
      .first()
    if (!row) return null
    const key = row.systemKey as JobRole | null
    if (!key || !JOB_ROLES.includes(key)) return null
    return { role: row, key }
  }

  static async listForJob(organizationId: string, jobId: string): Promise<JobMemberRow[]> {
    await this.ensureJobRoles(organizationId)
    const rows = await JobMember.query()
      .where('organization_id', organizationId)
      .where('job_id', jobId)
      .preload('user')
      .preload('role')
      .orderBy('created_at', 'asc')

    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      roleId: row.roleId,
      roleKey: row.role?.systemKey ?? null,
      roleName: row.role?.name ?? '',
      description: row.description ?? null,
      user: {
        id: row.user.id,
        firstName: row.user.firstName,
        lastName: row.user.lastName,
        email: row.user.email,
        role: row.user.role,
      },
    }))
  }

  static async findForJob(
    organizationId: string,
    jobId: string,
    userId: string
  ): Promise<JobMember | null> {
    if (!isUuid(jobId) || !isUuid(userId)) return null
    return JobMember.query()
      .where('organization_id', organizationId)
      .where('job_id', jobId)
      .where('user_id', userId)
      .first()
  }

  /**
   * Propriétaire, Administrateur et Recruteur gèrent l'équipe de n'importe
   * quel poste. Un Responsable de poste ne gère que les évaluateurs de son
   * poste. Les rôles personnalisés disposant de `team.invite` sont assimilés
   * aux gestionnaires d'organisation.
   */
  static async canManageMembers(
    actor: User,
    jobId: string,
    options: { allowManager?: boolean } = { allowManager: true }
  ): Promise<{ allowed: boolean; isJobManager: boolean }> {
    if (!actor.organizationId) return { allowed: false, isJobManager: false }

    const role = await this.jobRoleFor(actor, jobId)
    const isJobManager = role?.systemKey === 'manager'

    const orgManager =
      actor.role === 'owner' ||
      actor.role === 'admin' ||
      actor.role === 'recruiter' ||
      (await can(actor, 'team.invite'))

    if (orgManager) return { allowed: true, isJobManager }
    if (options.allowManager !== false && isJobManager) {
      return { allowed: true, isJobManager: true }
    }
    return { allowed: false, isJobManager }
  }

  /** Vrai si l'acteur gère l'équipe du poste au titre de son rôle d'organisation. */
  static async isOrganizationManager(actor: User): Promise<boolean> {
    if (!actor.organizationId) return false
    return (
      actor.role === 'owner' ||
      actor.role === 'admin' ||
      actor.role === 'recruiter' ||
      (await can(actor, 'team.invite'))
    )
  }

  static async jobRoleFor(
    user: { id: string; organizationId?: string | null },
    jobId: string,
    organizationId?: string | null
  ) {
    return jobRoleFor(user, jobId, organizationId ?? user.organizationId ?? null)
  }

  static async scopedJob(organizationId: string, jobId: string): Promise<Job | null> {
    if (!isUuid(jobId)) return null
    return Job.query().where('id', jobId).where('organization_id', organizationId).first()
  }

  static async scopedUser(organizationId: string, userId: string): Promise<User | null> {
    if (!isUuid(userId)) return null
    return User.query().where('id', userId).where('organization_id', organizationId).first()
  }
}

// Réexport pour éviter un import supplémentaire côté contrôleurs.
export { JOB_ROLE_LABELS, JOB_ROLE_PERMISSIONS }
