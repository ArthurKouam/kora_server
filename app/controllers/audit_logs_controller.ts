import type { HttpContext } from '@adonisjs/core/http'
import type Organization from '#models/organization'
import AuditLog from '#models/audit_log'
import AuditLogService from '#services/audit_log_service'
import { auditLogIndexValidator } from '#validators/settings'

function tenant(ctx: HttpContext): Organization {
  if (!ctx.organization) throw new Error('Organization middleware is missing')
  return ctx.organization
}

export default class AuditLogsController {
  async index(ctx: HttpContext) {
    const organization = tenant(ctx)
    const payload = await ctx.request.validateUsing(auditLogIndexValidator)

    const query = AuditLog.query()
      .where('organization_id', organization.id)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')

    if (payload.action) query.where('action', payload.action)
    if (payload.search) {
      const term = `%${payload.search.replace(/[%_\\]/g, '\\$&')}%`
      query.where((builder) => {
        builder
          .whereILike('description', term)
          .orWhereILike('action', term)
          .orWhereILike('actor_name', term)
          .orWhereILike('actor_email', term)
          .orWhereILike('resource_type', term)
      })
    }

    const logs = await query.paginate(payload.page ?? 1, payload.limit ?? 20)

    const actions = await AuditLog.query()
      .where('organization_id', organization.id)
      .distinct('action')
      .orderBy('action', 'asc')
      .select('action')

    return ctx.response.ok({
      data: logs.all().map((log) => AuditLogService.serialize(log)),
      meta: {
        ...logs.getMeta(),
        actions: actions.map((row) => row.action),
      },
    })
  }
}
