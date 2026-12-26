import { BasePolicy } from '@adonisjs/bouncer'
import Application from '#models/application'
import type Interview from '#models/interview'
import type User from '#models/user'
import { canOnJob } from '#services/authorization'

/**
 * Règles contextuelles sur les entretiens.
 *
 * Le RBAC global laisse passer les rôles d'organisation et les rôles de poste ;
 * ce Bouncer vérifie que la permission s'applique bien au poste de l'entretien
 * et, pour un simple évaluateur, que l'entretien lui est assigné.
 */
export default class InterviewPolicy extends BasePolicy {
  private async jobIdFor(interview: Interview): Promise<string | null> {
    const application = await Application.query()
      .where('id', interview.applicationId)
      .select('job_id')
      .first()
    return application?.jobId ?? null
  }

  async update(user: User, interview: Interview) {
    const jobId = await this.jobIdFor(interview)
    if (!jobId) return false
    return canOnJob(user, jobId, 'interviews.update', user.organizationId)
  }

  async updateFeedback(user: User, interview: Interview) {
    const jobId = await this.jobIdFor(interview)
    if (!jobId) return false

    const canFeedback = await canOnJob(
      user,
      jobId,
      'interviews.feedback',
      user.organizationId
    )
    if (!canFeedback) return false

    if (
      await canOnJob(user, jobId, 'interviews.update', user.organizationId)
    ) {
      return true
    }

    return interview.assignedTo === user.id
  }
}
