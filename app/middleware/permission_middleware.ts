import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { Permission } from '#services/authorization'
import { hasPermissionAnywhere } from '#services/authorization'

/**
 * RBAC global : vérifie que le rôle d'organisation de l'utilisateur couvre la
 * permission demandée. Pour les permissions accordées par un rôle de poste, le
 * middleware laisse passer dès que l'utilisateur détient la permission sur au
 * moins un poste ; les contrôleurs vérifient ensuite le poste précis.
 *
 * Usage dans routes.ts :
 *   router.post(...).use(middleware.permission({ permission: ['jobs.create'] }))
 */
export default class PermissionMiddleware {
  async handle(ctx: HttpContext, next: NextFn, options: { permission: Permission[] }) {
    const user = ctx.auth.use('web').getUserOrFail()
    const checks = await Promise.all(
      options.permission.map((permission) => hasPermissionAnywhere(user, permission))
    )
    const allowed = checks.some(Boolean)

    if (!allowed) {
      return ctx.response.forbidden({ error: 'Insufficient permissions' })
    }

    await next()
  }
}
