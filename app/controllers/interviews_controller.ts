import Application from '#models/application'
import Interview from '#models/interview'
import InterviewSlotRequest from '#models/interview_slot_request'
import User from '#models/user'
import SendInterviewAssignmentEmail from '#jobs/send_interview_assignment_email'
import SendInterviewInvitationEmail from '#jobs/send_interview_invitation_email'
import SendSlotRequestEmail from '#jobs/send_slot_request_email'
import { dispatchEmailJob } from '#services/email_dispatch'
import { encryptEmailSecret } from '#services/email_job_secrets'
import InterviewTokenService from '#services/interview_token_service'
import {
  createInterviewValidator,
  createSlotRequestValidator,
  updateInterviewValidator,
} from '#validators/interview'
import type { HttpContext } from '@adonisjs/core/http'
import InterviewPolicy from '#policies/interview_policy'
import AuditLogService from '#services/audit_log_service'
import { accessibleJobIdsForAny } from '#services/authorization'
import AccessScope from '#services/access_scope'
import { DateTime } from 'luxon'

export default class InterviewsController {
  /**
   * GET /interviews
   * Liste consolidée des entretiens de l'organisation.
   */
  async indexAll({ auth, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organizationId = user.organizationId

    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const accessibleJobIds = await accessibleJobIdsForAny(
      user,
      ['interviews.feedback', 'interviews.update'],
      organizationId
    )
    if (accessibleJobIds.length === 0) {
      return response.ok([])
    }
    const interviews = await Interview.query()
      .join('applications', 'applications.id', 'interviews.application_id')
      .join('jobs', 'jobs.id', 'applications.job_id')
      .where('jobs.organization_id', organizationId)
      .whereIn('jobs.id', accessibleJobIds)
      .preload('application', (applicationsQuery) =>
        applicationsQuery.preload('candidate').preload('job')
      )
      .preload('assignee')
      .select('interviews.*')
      .orderBy('interviews.scheduled_at', 'desc')
      .limit(100)

    return response.ok(interviews)
  }

  private async scopedApplication(
    auth: HttpContext['auth'],
    applicationId: string,
    permission: 'applications.read' | 'interviews.schedule'
  ) {
    const user = auth.use('web').getUserOrFail()
    return AccessScope.scopedApplication(user, applicationId, permission)
  }

  /**
   * Prévient l'interviewer assigné par email (création ou réassignation).
   * L'envoi passe par un job et n'échoue jamais la requête métier.
   */
  private async notifyAssignee(interview: Interview, assignee: User) {
    if (!interview.scheduledAt) return

    const application = await Application.find(interview.applicationId)
    if (!application) return

    const [candidate, job] = await Promise.all([
      application.related('candidate').query().first(),
      application.related('job').query().first(),
    ])
    const organization = job ? await job.related('organization').query().first() : null
    if (!candidate || !job || !organization) return

    const appBaseUrl = process.env.APP_URL?.replace(/\/$/, '') ?? ''
    await dispatchEmailJob(SendInterviewAssignmentEmail, {
      to: assignee.email,
      interviewerFirstName: assignee.firstName,
      candidateName:
        `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim() || candidate.email,
      jobTitle: job.title,
      organizationName: organization.name,
      organizationId: organization.id,
      applicationId: application.id,
      scheduledAtIso: interview.scheduledAt.toISO()!,
      timeZone: organization.timezone ?? 'Africa/Douala',
      meetingOrLocation: interview.meetingUrl ?? interview.location ?? null,
      appBaseUrl,
    })
  }

  /**
   * GET /applications/:id/interviews
   */
  async indexForApplication({ auth, params, response }: HttpContext) {
    const application = await this.scopedApplication(auth, String(params.id), 'applications.read')
    if (!application) return response.notFound({ error: 'Application not found' })

    const interviews = await Interview.query()
      .where('application_id', application.id)
      .preload('assignee')
      .preload('evaluations', (evaluationsQuery) =>
        evaluationsQuery.preload('evaluator').orderBy('created_at', 'asc')
      )
      .orderBy('scheduled_at', 'desc')

    return response.ok(interviews)
  }

  /**
   * POST /applications/:id/interviews - planifie un entretien.
   */
  async store({ auth, params, request, response }: HttpContext) {
    const application = await this.scopedApplication(auth, String(params.id), 'interviews.schedule')
    if (!application) return response.notFound({ error: 'Application not found' })

    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) return response.forbidden({ error: 'No organization' })
    const payload = await request.validateUsing(createInterviewValidator)

    // L'interviewer doit être un membre de l'organisation, mais son rôle est
    // libre : n'importe qui peut être assigné, pas seulement `interviewer`.
    let assignee: User | null = null
    if (payload.assignedTo) {
      assignee = await User.query()
        .where('id', payload.assignedTo)
        .where('organization_id', user.organizationId)
        .first()
      if (!assignee) {
        return response.unprocessableEntity({
          error: 'L’interviewer doit être membre de votre organisation.',
        })
      }
    }

    const interview = await Interview.create({
      applicationId: application.id,
      createdBy: user.id,
      assignedTo: payload.assignedTo ?? null,
      scheduledAt: DateTime.fromISO(payload.scheduledAt),
      duration: payload.duration ?? null,
      type: payload.type ?? null,
      location: payload.location ?? null,
      meetingUrl: payload.meetingUrl ?? null,
      notes: payload.notes ?? null,
      status: 'scheduled',
    })

    // Invitation avec confirmation du candidat (défaut : envoyée)
    let confirmToken: string | null = null
    if (payload.sendInvite !== false) {
      const candidate = await application.related('candidate').query().first()
      const job = await application.related('job').query().first()
      if (candidate && job) {
        confirmToken = InterviewTokenService.encode('invite', interview.id)
        const organization = await job.related('organization').query().first()
        const appBaseUrl = process.env.APP_URL?.replace(/\/$/, '') ?? ''
        await dispatchEmailJob(SendInterviewInvitationEmail, {
          to: candidate.email,
          candidateName:
            `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim() || candidate.email,
          jobTitle: job.title,
          organizationName: organization?.name ?? 'Korahire',
          organizationId: organization!.id,
          applicationId: application.id,
          scheduledAtIso: interview.scheduledAt!.toISO()!,
          timeZone: organization?.timezone ?? 'Africa/Douala',
          meetingOrLocation: interview.meetingUrl ?? interview.location ?? null,
          appBaseUrl,
          encryptedConfirmToken: encryptEmailSecret(confirmToken),
        })
      }
    }

    if (assignee) {
      await this.notifyAssignee(interview, assignee)
    }

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'interview.scheduled',
      resourceType: 'interview',
      resourceId: interview.id,
      description: `Entretien planifié pour la candidature ${application.id}`,
      metadata: {
        applicationId: application.id,
        assignedTo: interview.assignedTo,
        scheduledAt: interview.scheduledAt?.toISO() ?? null,
        type: interview.type,
      },
      request,
    })

    return response.created({ ...interview.serialize(), confirmToken })
  }

  /**
   * POST /applications/:id/slot-requests
   * Demande au candidat de choisir N créneaux dans une période donnée.
   */
  async requestSlots({ auth, params, request, response }: HttpContext) {
    const application = await this.scopedApplication(auth, String(params.id), 'interviews.schedule')
    if (!application) return response.notFound({ error: 'Application not found' })

    const payload = await request.validateUsing(createSlotRequestValidator)

    if (payload.periodStart > payload.periodEnd) {
      return response.unprocessableEntity({
        errors: [{ field: 'periodEnd', message: 'La fin de période doit être après le début.' }],
      })
    }

    const candidate = await application.related('candidate').query().first()
    const job = await application.related('job').query().first()
    if (!candidate || !job) {
      return response.notFound({ error: 'Candidate or job not found' })
    }

    const slotRequest = await InterviewSlotRequest.create({
      applicationId: application.id,
      requestedSlots: payload.requestedSlots,
      periodStart: DateTime.fromISO(`${payload.periodStart}T00:00:00`),
      periodEnd: DateTime.fromISO(`${payload.periodEnd}T23:59:59`),
      status: 'pending',
    })

    const token = InterviewTokenService.encode('slots', slotRequest.id)
    const organization = await job.related('organization').query().first()
    const appBaseUrl = process.env.APP_URL?.replace(/\/$/, '') ?? ''

    await dispatchEmailJob(SendSlotRequestEmail, {
      to: candidate.email,
      candidateName:
        `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim() || candidate.email,
      jobTitle: job.title,
      organizationName: organization?.name ?? 'Korahire',
      organizationId: organization!.id,
      applicationId: application.id,
      slotsCount: payload.requestedSlots,
      periodStartIso: `${payload.periodStart}T00:00:00`,
      periodEndIso: `${payload.periodEnd}T23:59:59`,
      appBaseUrl,
      encryptedToken: encryptEmailSecret(token),
    })

    return response.created(slotRequest)
  }

  /**
   * PUT /interviews/:id - statut et notes.
   */
  async update({ auth, bouncer, params, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organizationId = user.organizationId
    if (!organizationId) return response.forbidden({ error: 'No organization' })

    const interview = await Interview.query()
      .where('id', String(params.id))
      .andWhereHas('application', (applicationsQuery) =>
        applicationsQuery.whereHas('job', (jobsQuery) =>
          jobsQuery.where('organization_id', organizationId)
        )
      )
      .first()

    if (!interview) return response.notFound({ error: 'Interview not found' })

    const payload = await request.validateUsing(updateInterviewValidator)
    const application = await Application.query()
      .where('id', interview.applicationId)
      .select('job_id')
      .firstOrFail()
    const canUpdate = await AccessScope.canOnJob(user, application.jobId, 'interviews.update')

    // RBAC par poste via la matrice, règle ressource via le Bouncer :
    // un évaluateur ne peut intervenir que sur ses entretiens assignés,
    // et uniquement pour y déposer son feedback (notes).
    let notesOnly = false
    if (canUpdate) {
      await bouncer.with(InterviewPolicy).authorize('update', interview)
    } else {
      await bouncer.with(InterviewPolicy).authorize('updateFeedback', interview)
      notesOnly = true

      /**
       * L'interviewer ne dépose que son feedback : accepter silencieusement un
       * statut ou une réassignation puis les ignorer donnerait une fausse
       * confirmation au client.
       */
      const forbiddenKeys = [
        'status',
        'assignedTo',
        'scheduledAt',
        'duration',
        'type',
        'location',
        'meetingUrl',
      ] as const
      const attempted = forbiddenKeys.filter((key) => payload[key] !== undefined)
      if (attempted.length > 0) {
        return response.forbidden({
          error: 'Un évaluateur ne peut modifier que ses notes d’entretien.',
        })
      }
    }

    const previousAssignedTo = interview.assignedTo
    const previousStatus = interview.status
    let nextAssignee: User | null = null

    if (payload.notes !== undefined) interview.notes = payload.notes
    if (!notesOnly) {
      if (payload.assignedTo) {
        nextAssignee = await User.query()
          .where('id', payload.assignedTo)
          .where('organization_id', organizationId)
          .first()
        if (!nextAssignee) {
          return response.unprocessableEntity({
            error: 'L’interviewer doit être membre de votre organisation.',
          })
        }
      }

      if (payload.status !== undefined) interview.status = payload.status
      if (payload.assignedTo !== undefined) interview.assignedTo = payload.assignedTo
      if (payload.scheduledAt !== undefined)
        interview.scheduledAt = DateTime.fromISO(payload.scheduledAt)
      if (payload.duration !== undefined) interview.duration = payload.duration
      if (payload.type !== undefined) interview.type = payload.type
      if (payload.location !== undefined) interview.location = payload.location
      if (payload.meetingUrl !== undefined) interview.meetingUrl = payload.meetingUrl
    }
    await interview.save()

    if (nextAssignee && nextAssignee.id !== previousAssignedTo) {
      await this.notifyAssignee(interview, nextAssignee)
    }

    if (!notesOnly) {
      await AuditLogService.record({
        organizationId,
        actor: user,
        action: 'interview.updated',
        resourceType: 'interview',
        resourceId: interview.id,
        description:
          previousStatus !== interview.status
            ? `Entretien : statut ${previousStatus} → ${interview.status}`
            : 'Entretien modifié',
        metadata: {
          status: interview.status,
          assignedTo: interview.assignedTo,
          fields: Object.keys(payload),
        },
        request,
      })
    }

    return response.ok(interview)
  }
}
