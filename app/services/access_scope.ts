import Application from '#models/application'
import Job from '#models/job'
import User from '#models/user'
import {
  Permission,
  accessibleJobIds,
  canOnJob,
  effectivePermissions,
} from '#services/authorization'

/**
 * Helpers de portée par poste. Le rôle d'organisation donne accès à tous les
 * postes ; un rôle de poste ne donne accès qu'aux postes auxquels il est
 * rattaché. Toute lecture ou écriture d'une ressource liée à un poste passe
 * par ces helpers, jamais par le seul `organization_id`.
 */
export default class AccessScope {
  static async hasOrgPermission(user: User, permission: Permission): Promise<boolean> {
    if (!user.organizationId) return false
    const permissions = await effectivePermissions(user.role, user.organizationId)
    return permissions.includes(permission)
  }

  static async jobIds(user: User, permission: Permission): Promise<string[]> {
    if (!user.organizationId) return []
    return accessibleJobIds(user, permission, user.organizationId)
  }

  static async canOnJob(user: User, jobId: string, permission: Permission): Promise<boolean> {
    if (!user.organizationId) return false
    return canOnJob(user, jobId, permission, user.organizationId)
  }

  static async scopedJob(user: User, jobId: string, permission: Permission): Promise<Job | null> {
    if (!user.organizationId) return null
    if (!(await this.canOnJob(user, jobId, permission))) return null
    return Job.query()
      .where('id', jobId)
      .where('organization_id', user.organizationId)
      .first()
  }

  /**
   * Charge une candidature uniquement si son poste appartient à l'organisation
   * et accorde la permission demandée (rôle d'organisation ou rôle de poste).
   */
  static async scopedApplication(
    user: User,
    applicationId: string,
    permission: Permission
  ): Promise<Application | null> {
    if (!user.organizationId) return null
    const application = await Application.query()
      .where('id', applicationId)
      .andWhereHas('job', (jobsQuery) => jobsQuery.where('organization_id', user.organizationId!))
      .first()
    if (!application) return null
    if (!(await this.canOnJob(user, application.jobId, permission))) return null
    return application
  }

  /** Filtre une requête de candidatures sur les postes accordant la permission. */
  static async applicationJobIds(user: User, permission: Permission): Promise<string[]> {
    return this.jobIds(user, permission)
  }
}
