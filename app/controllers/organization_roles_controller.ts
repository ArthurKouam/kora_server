import type { HttpContext } from '@adonisjs/core/http'
import type Organization from '#models/organization'
import OrganizationRole from '#models/organization_role'
import AuditLogService from '#services/audit_log_service'
import {
  BUILT_IN_ROLE_LABELS,
  PERMISSION_CATALOG,
  ROLE_PERMISSIONS,
  USER_ROLES,
  normalizePermissionList,
} from '#services/authorization'
import OrganizationRoleService from '#services/organization_role_service'
import { organizationRoleValidator } from '#validators/settings'

function tenant(ctx: HttpContext): Organization {
  if (!ctx.organization) throw new Error('Organization middleware is missing')
  return ctx.organization
}

function roleResponse(
  role: OrganizationRole,
  usage: { members: number; pendingInvitations: number } = { members: 0, pendingInvitations: 0 }
) {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    permissions: normalizePermissionList(role.permissions),
    usage,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  }
}

export default class OrganizationRolesController {
  async index(ctx: HttpContext) {
    const organization = tenant(ctx)
    const [roles, usage] = await Promise.all([
      OrganizationRoleService.list(organization.id),
      OrganizationRoleService.usage(organization.id),
    ])

    return ctx.response.ok({
      data: roles.map((role) =>
        roleResponse(role, usage.get(role.id) ?? { members: 0, pendingInvitations: 0 })
      ),
      builtIn: USER_ROLES.map((role) => ({
        value: role,
        label: BUILT_IN_ROLE_LABELS[role],
        permissions: [...ROLE_PERMISSIONS[role]],
      })),
      permissions: PERMISSION_CATALOG,
    })
  }

  async store(ctx: HttpContext) {
    const organization = tenant(ctx)
    const user = ctx.auth.use('web').getUserOrFail()
    const payload = await ctx.request.validateUsing(organizationRoleValidator)

    if (await OrganizationRoleService.nameExists(organization.id, payload.name)) {
      return ctx.response.conflict({ error: 'Un rôle porte déjà ce nom.' })
    }

    const role = await OrganizationRoleService.create(organization, user, payload)

    await AuditLogService.record({
      organizationId: organization.id,
      actor: user,
      action: 'role.created',
      resourceType: 'role',
      resourceId: role.id,
      description: `Rôle personnalisé « ${role.name} » créé`,
      metadata: { name: role.name, permissions: normalizePermissionList(role.permissions) },
      request: ctx.request,
    })

    return ctx.response.created(await ctx.serialize(roleResponse(role)))
  }

  async update(ctx: HttpContext) {
    const organization = tenant(ctx)
    const user = ctx.auth.use('web').getUserOrFail()
    const role = await OrganizationRoleService.findScoped(organization.id, String(ctx.params.id))

    if (!role) return ctx.response.notFound({ error: 'Role not found' })

    const payload = await ctx.request.validateUsing(organizationRoleValidator)
    if (await OrganizationRoleService.nameExists(organization.id, payload.name, role.id)) {
      return ctx.response.conflict({ error: 'Un rôle porte déjà ce nom.' })
    }

    const previous = { name: role.name, permissions: normalizePermissionList(role.permissions) }
    await OrganizationRoleService.update(role, payload)

    await AuditLogService.record({
      organizationId: organization.id,
      actor: user,
      action: 'role.updated',
      resourceType: 'role',
      resourceId: role.id,
      description: `Rôle personnalisé « ${role.name} » modifié`,
      metadata: {
        previousName: previous.name,
        name: role.name,
        previousPermissions: previous.permissions,
        permissions: normalizePermissionList(role.permissions),
      },
      request: ctx.request,
    })

    const usage = await OrganizationRoleService.usage(organization.id)
    return ctx.response.ok(
      await ctx.serialize(
        roleResponse(role, usage.get(role.id) ?? { members: 0, pendingInvitations: 0 })
      )
    )
  }

  async destroy(ctx: HttpContext) {
    const organization = tenant(ctx)
    const user = ctx.auth.use('web').getUserOrFail()
    const role = await OrganizationRoleService.findScoped(organization.id, String(ctx.params.id))

    if (!role) return ctx.response.notFound({ error: 'Role not found' })

    const result = await OrganizationRoleService.destroy(role)
    if (!result.ok) {
      return ctx.response.conflict({
        error: 'Ce rôle est encore attribué à des membres ou des invitations en attente.',
        code: 'role_in_use',
        usage: result.usage,
      })
    }

    await AuditLogService.record({
      organizationId: organization.id,
      actor: user,
      action: 'role.deleted',
      resourceType: 'role',
      resourceId: role.id,
      description: `Rôle personnalisé « ${role.name} » supprimé`,
      metadata: { name: role.name },
      request: ctx.request,
    })

    return ctx.response.ok({ id: role.id })
  }
}
