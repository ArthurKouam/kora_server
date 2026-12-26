import Application from '#models/application'
import Interview from '#models/interview'
import InterviewSlotRequest from '#models/interview_slot_request'
import SendSlotsConfirmationEmail from '#jobs/send_slots_confirmation_email'
import { dispatchEmailJob } from '#services/email_dispatch'
import InterviewTokenService from '#services/interview_token_service'
import { submitSlotsValidator } from '#validators/career'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'

/**
 * Confirmation d'entretien par le candidat (public, via lien email).
 */
export default class CareerInterviewsController {
  /**
   * ── CONFIRMATION D'ENTRETIEN PAR LE CANDIDAT (public, via lien email) ──
   */

  /**
   * GET /career/interview-slots/:token
   * Informations de la demande de créneaux pour la page publique.
   */
  async showSlotRequest({ params, response }: HttpContext) {
    const decoded = InterviewTokenService.decode(String(params.token))
    if (!decoded || decoded.kind !== 'slots') {
      return response.notFound({ error: 'Invalid link' })
    }

    const slotRequest = await InterviewSlotRequest.find(decoded.id)
    if (!slotRequest) return response.notFound({ error: 'Request not found' })

    const application = await slotRequest.related('application').query().preload('job').first()
    if (!application) return response.notFound({ error: 'Application not found' })
    const job = await application.related('job').query().first()
    const candidate = await application.related('candidate').query().first()
    const organization = job ? await job.related('organization').query().first() : null

    return response.ok({
      candidateName: candidate
        ? `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim()
        : '',
      jobTitle: job?.title ?? '',
      organizationName: organization?.name ?? '',
      requestedSlots: slotRequest.requestedSlots,
      periodStart: slotRequest.periodStart.toISODate(),
      periodEnd: slotRequest.periodEnd.toISODate(),
      answered: slotRequest.status !== 'pending',
      chosenSlots: slotRequest.chosenSlots ?? null,
    })
  }

  /**
   * POST /career/interview-slots/:token
   * Le candidat choisit N créneaux → création des entretiens confirmés.
   */
  async submitSlots({ params, request, response }: HttpContext) {
    const decoded = InterviewTokenService.decode(String(params.token))
    if (!decoded || decoded.kind !== 'slots') {
      return response.notFound({ error: 'Invalid link' })
    }

    const slotRequest = await InterviewSlotRequest.find(decoded.id)
    if (!slotRequest) return response.notFound({ error: 'Request not found' })
    if (slotRequest.status !== 'pending') {
      return response.conflict({ error: 'Créneaux déjà transmis.' })
    }

    const payload = await request.validateUsing(submitSlotsValidator)

    if (payload.slots.length !== slotRequest.requestedSlots) {
      return response.unprocessableEntity({
        error: `Veuillez choisir exactement ${slotRequest.requestedSlots} créneau(x).`,
      })
    }

    // Chaque créneau doit être unique et compris dans la période
    const start = DateTime.fromISO(`${slotRequest.periodStart.toISODate()}T00:00:00`)
    const end = DateTime.fromISO(`${slotRequest.periodEnd.toISODate()}T23:59:59`)
    const seen = new Set<string>()
    for (const slot of payload.slots) {
      const date = DateTime.fromISO(slot)
      if (!date.isValid || date < start || date > end) {
        return response.unprocessableEntity({
          error:
            'Chaque créneau doit être une date/heure valide comprise dans la période demandée.',
        })
      }
      const normalized = date.toISO()!
      if (seen.has(normalized)) {
        return response.unprocessableEntity({ error: 'Créneaux en double.' })
      }
      seen.add(normalized)
    }

    // Transaction atomique : création des entretiens + marquage de la demande.
    // Idempotent face aux soumissions concurrentes grâce au re-check en transaction.
    let chosenSlotsIso: string[] = []
    await Application.transaction(async (trx) => {
      const fresh = await InterviewSlotRequest.find(slotRequest.id, { client: trx })
      if (!fresh || fresh.status !== 'pending') {
        throw new Error('SLOTS_ALREADY_SUBMITTED')
      }

      const chosen: string[] = []
      for (const slot of seen) {
        await Interview.create(
          {
            applicationId: fresh.applicationId,
            scheduledAt: DateTime.fromISO(slot),
            status: 'scheduled',
            candidateConfirmation: 'confirmed',
            candidateConfirmedAt: DateTime.now(),
          },
          { client: trx }
        )
        chosen.push(slot)
        chosenSlotsIso.push(slot)
      }

      fresh.status = 'answered'
      // Les tableaux sont sérialisés en array-literals Postgres par le driver :
      // on passe une chaîne JSON explicite pour que jsonb la parse correctement.
      fresh.chosenSlots = JSON.stringify(chosen) as never
      await fresh.save()
    }).catch((error) => {
      if ((error as Error).message === 'SLOTS_ALREADY_SUBMITTED') {
        return response.conflict({ error: 'Créneaux déjà transmis.' })
      }
      throw error
    })

    // Récap par email au candidat
    const application = await slotRequest.related('application').query().first()
    const chosenSlots = chosenSlotsIso.map((slot) => DateTime.fromISO(slot).toISO()!)
    if (application) {
      const candidate = await application.related('candidate').query().first()
      const job = await application.related('job').query().first()
      if (candidate && job) {
        const organization = await job.related('organization').query().first()
        await dispatchEmailJob(SendSlotsConfirmationEmail, {
          to: candidate.email,
          candidateName:
            `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim() || candidate.email,
          jobTitle: job.title,
          organizationId: job.organizationId,
          applicationId: application.id,
          chosenSlotsIso: chosenSlots,
          timeZone: organization?.timezone ?? 'Africa/Douala',
        })
      }
    }

    return response.created({
      chosenSlots: chosenSlots.map((slot) => DateTime.fromISO(slot).toISO()),
    })
  }

  /**
   * GET /career/interview-invitations/:token
   * Détails de l'entretien lié à une invitation, pour que le candidat sache quand
   * et où il est attendu avant de répondre.
   */
  async showInvitation({ params, response }: HttpContext) {
    const decoded = InterviewTokenService.decode(String(params.token))
    if (!decoded || decoded.kind !== 'invite') {
      return response.notFound({ error: 'Invalid link' })
    }

    const interview = await Interview.find(decoded.id)
    if (!interview) return response.notFound({ error: 'Interview not found' })

    const application = await interview.related('application').query().first()
    if (!application) return response.notFound({ error: 'Application not found' })

    const [candidate, job] = await Promise.all([
      application.related('candidate').query().first(),
      application.related('job').query().first(),
    ])
    const organization = job ? await job.related('organization').query().first() : null

    return response.ok({
      candidateName: candidate
        ? `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim()
        : '',
      jobTitle: job?.title ?? '',
      organizationName: organization?.name ?? '',
      timeZone: organization?.timezone ?? 'Africa/Douala',
      scheduledAt: interview.scheduledAt?.toISO(),
      duration: interview.duration,
      type: interview.type,
      location: interview.location,
      meetingUrl: interview.meetingUrl,
      status: interview.status,
      confirmation: interview.candidateConfirmation,
      confirmedAt: interview.candidateConfirmedAt?.toISO(),
    })
  }

  /**
   * POST /career/interview-confirmations/:token
   * Le candidat confirme ou décline un entretien planifié.
   */
  async respondToInvitation({ params, request, response }: HttpContext) {
    const decisionValidatorData = request.body()
    const decision = decisionValidatorData?.decision

    if (decision !== 'confirmed' && decision !== 'declined') {
      return response.unprocessableEntity({ error: 'Décision invalide.' })
    }

    const decoded = InterviewTokenService.decode(String(params.token))
    if (!decoded || decoded.kind !== 'invite') {
      return response.notFound({ error: 'Invalid link' })
    }

    const interview = await Interview.find(decoded.id)
    if (!interview) return response.notFound({ error: 'Interview not found' })

    interview.candidateConfirmation = decision
    interview.candidateConfirmedAt = DateTime.now()
    await interview.save()

    return response.ok({
      interviewId: interview.id,
      decision: interview.candidateConfirmation,
      confirmedAt: interview.candidateConfirmedAt,
    })
  }
}
