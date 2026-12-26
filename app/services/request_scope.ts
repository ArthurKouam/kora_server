import type { HttpContext } from '@adonisjs/core/http'
import type Organization from '#models/organization'
import OrganizationModel from '#models/organization'
import type User from '#models/user'

/**
 * Tenant posé par le middleware `requireOrganization`.
 * Lève une erreur explicite si la route a oublié de le brancher.
 */
export function tenant(ctx: HttpContext): Organization {
  if (!ctx.organization) throw new Error('Organization middleware is missing')
  return ctx.organization
}

/**
 * Organisation de l'utilisateur authentifié, ou `null` s'il n'y en a pas.
 * À chaque appelant de transformer `null` en 403 selon le contrat de sa route.
 */
export async function organizationForUser(
  user: Pick<User, 'organizationId'>
): Promise<Organization | null> {
  if (!user.organizationId) return null
  return OrganizationModel.find(user.organizationId)
}

/** Vérifie qu'un payload ne contient que les clés autorisées (allowlist stricte). */
export function hasOnlyKeys(value: unknown, allowed: string[]): boolean {
  if (value === undefined || value === null) return true
  if (typeof value !== 'object' || Array.isArray(value)) return false
  return Object.keys(value).every((key) => allowed.includes(key))
}
