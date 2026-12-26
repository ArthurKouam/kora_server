import Organization from '#models/organization'
import OrganizationRole from '#models/organization_role'
import TeamInvitation from '#models/team_invitation'
import User from '#models/user'
import db from '@adonisjs/lucid/services/db'
import {
  BUILT_IN_ROLE_LABELS,
  Permission,
  customRoleId,
  customRoleKey,
  isBuiltInRole,
  normalizePermissionList,
} from '#services/authorization'
import PlanService from '#services/plan_service'

export const INVITABLE_BUILT_IN_ROLES = ['admin', 'recruiter', 'member'] as const

export interface OrganizationRolePayload {
  name: string
  description?: string | null
  permissions: string[]
}

export interface OrganizationRoleUsage {
  members: number
  pendingInvitations: number
}

export type DeleteRoleResult =
  | { ok: true }
  | { ok: false; reason: 'in_use'; usage: OrganizationRoleUsage }

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function roleUsageKey(role: string) {
  return customRoleId(role) ?? ''
}

export default class OrganizationRoleService {
  static isUuid(value: string): boolean {
    return UUID_PATTERN.test(value)
  }

  static async list(organizationId: string) {
    return OrganizationRole.query()
      .where('organization_id', organizationId)
      .where('scope', 'organization')
      .orderBy('created_at', 'asc')
  }

  static async findScoped(organizationId: string, id: string) {
    if (!this.isUuid(id)) return null
    return OrganizationRole.query()
      .where('id', id)
      .where('organization_id', organizationId)
      .where('scope', 'organization')
      .first()
  }

  static async nameExists(
    organizationId: string,
    name: string,
    excludeId?: string | null
  ): Promise<boolean> {
    const query = OrganizationRole.query()
      .where('organization_id', organizationId)
      .where('scope', 'organization')
      .whereRaw('LOWER(name) = ?', [name.trim().toLowerCase()])
    if (excludeId) query.whereNot('id', excludeId)
    return Boolean(await query.first())
  }

  static async create(
    organization: Organization,
    createdBy: User,
    payload: OrganizationRolePayload
  ): Promise<OrganizationRole> {
    return OrganizationRole.create({
      organizationId: organization.id,
      createdByUserId: createdBy.id,
      name: payload.name.trim(),
      description: payload.description?.trim() || null,
      // `pg` sérialise un tableau JS en littéral Postgres : on écrit du JSON.
      permissions: JSON.stringify(normalizePermissionList(payload.permissions)),
      scope: 'organization',
      systemKey: null,
    })
  }

  static async update(
    role: OrganizationRole,
    payload: OrganizationRolePayload
  ): Promise<OrganizationRole> {
    role.name = payload.name.trim()
    role.description = payload.description?.trim() || null
    role.permissions = JSON.stringify(normalizePermissionList(payload.permissions))
    await role.save()
    return role
  }

  static async usage(organizationId: string): Promise<Map<string, OrganizationRoleUsage>> {
    const [members, invitations] = await Promise.all([
      User.query()
        .where('organization_id', organizationId)
        .where('role', 'like', `${customRoleKey('')}%`)
        .select('role'),
      TeamInvitation.query()
        .where('organization_id', organizationId)
        .where('status', 'pending')
        .where('role', 'like', `${customRoleKey('')}%`)
        .select('role'),
    ])

    const usage = new Map<string, OrganizationRoleUsage>()
    const ensure = (id: string) => {
      const current = usage.get(id) ?? { members: 0, pendingInvitations: 0 }
      usage.set(id, current)
      return current
    }

    for (const member of members) {
      const id = roleUsageKey(member.role)
      if (id) ensure(id).members += 1
    }
    for (const invitation of invitations) {
      const id = roleUsageKey(invitation.role)
      if (id) ensure(id).pendingInvitations += 1
    }

    return usage
  }

  static async destroy(role: OrganizationRole): Promise<DeleteRoleResult> {
    const [membersRow, invitationsRow] = await Promise.all([
      db
        .from('users')
        .where('organization_id', role.organizationId)
        .where('role', customRoleKey(role.id))
        .count('* as total')
        .first(),
      db
        .from('team_invitations')
        .where('organization_id', role.organizationId)
        .where('status', 'pending')
        .where('role', customRoleKey(role.id))
        .count('* as total')
        .first(),
    ])

    const usage = {
      members: Number((membersRow as { total?: string | number } | null)?.total ?? 0),
      pendingInvitations: Number(
        (invitationsRow as { total?: string | number } | null)?.total ?? 0
      ),
    }

    if (usage.members > 0 || usage.pendingInvitations > 0) {
      return { ok: false, reason: 'in_use', usage }
    }

    await role.delete()
    return { ok: true }
  }

  static async assignableRoles(
    organization: Organization
  ): Promise<Array<{ value: string; label: string; custom: boolean }>> {
    const builtIn = INVITABLE_BUILT_IN_ROLES.map((role) => ({
      value: role,
      label: BUILT_IN_ROLE_LABELS[role],
      custom: false,
    }))

    if (!(await PlanService.hasFeature(organization, 'permissions'))) return builtIn

    const roles = await OrganizationRole.query()
      .where('organization_id', organization.id)
      .where('scope', 'organization')
      .orderBy('name', 'asc')

    return [
      ...builtIn,
      ...roles.map((role) => ({
        value: customRoleKey(role.id),
        label: role.name,
        custom: true,
      })),
    ]
  }

  /**
   * Valide un rôle reçu du client pour une invitation ou un changement de rôle.
   * `owner` n'est jamais attribuable par ce chemin, et les rôles personnalisés
   * restent soumis à la capacité `permissions` du forfait.
   */
  static async resolveAssignableRole(
    organization: Organization,
    role: string
  ): Promise<string | null> {
    const value = role.trim()
    if ((INVITABLE_BUILT_IN_ROLES as readonly string[]).includes(value)) return value

    const id = customRoleId(value)
    if (!id) return null
    if (!(await PlanService.hasFeature(organization, 'permissions'))) return null

    const exists = await OrganizationRole.query()
      .where('id', id)
      .where('organization_id', organization.id)
      .where('scope', 'organization')
      .select('id')
      .first()
    return exists ? customRoleKey(id) : null
  }

  static async labels(organizationId: string, roles: string[]): Promise<Map<string, string>> {
    const labels = new Map<string, string>()
    const customIds: string[] = []

    for (const role of roles) {
      if (isBuiltInRole(role)) {
        labels.set(role, BUILT_IN_ROLE_LABELS[role])
      } else {
        const id = customRoleId(role)
        if (id) customIds.push(id)
      }
    }

    if (customIds.length) {
      const uniqueIds = Array.from(new Set(customIds))
      const customRoles = await OrganizationRole.query()
        .where('organization_id', organizationId)
        .where('scope', 'organization')
        .whereIn('id', uniqueIds)
        .select('id', 'name')
      for (const role of customRoles) labels.set(customRoleKey(role.id), role.name)
    }

    return labels
  }

  static async labelForRole(organizationId: string, role: string): Promise<string> {
    const labels = await this.labels(organizationId, [role])
    return labels.get(role) ?? role
  }

  static permissionsOf(role: OrganizationRole | { permissions: unknown }): Permission[] {
    return normalizePermissionList(role.permissions)
  }
}
