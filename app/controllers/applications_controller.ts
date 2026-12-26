import Application from '#models/application'
import ApplicationStatusHistory from '#models/application_status_history'
import CandidateDocument from '#models/candidate_document'
import TalentPoolEntry from '#models/talent_pool_entry'
import { streamCandidateDocument } from '#services/document_download'
import AuditLogService from '#services/audit_log_service'
import AccessScope from '#services/access_scope'
import Mailer from '#services/mailer'
import { updateApplicationStatusValidator } from '#validators/application'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'

/** Statuts finaux : une candidature qui y entre ne peut plus en sortir. */
const TERMINAL_STATUSES = new Set(['hired', 'rejected', 'withdrawn'])

export default class ApplicationsController {
  /**
   * GET /applications/:id
   * Détail d'une candidature avec le candidat, le poste et les documents.
   */
  async show({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organizationId = user.organizationId

    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const scoped = await AccessScope.scopedApplication(
      user,
      String(params.id),
      'applications.read'
    )
    if (!scoped) return response.notFound({ error: 'Application not found' })

    const application = await Application.query()
      .where('id', scoped.id)
      .preload('candidate')
      .preload('job', (jobsQuery) =>
        jobsQuery
          .select('id', 'title', 'slug', 'location', 'city', 'country')
          .preload('evaluationCriteria', (criteriaQuery) =>
            criteriaQuery.orderBy('position', 'asc')
          )
      )
      .preload('cvDocument', (documentQuery) => documentQuery.preload('cvParse'))
      .preload('evaluations', (evaluationsQuery) =>
        evaluationsQuery.preload('evaluator').orderBy('created_at', 'asc')
      )
      .preload('notes', (notesQuery) => notesQuery.preload('author').orderBy('created_at', 'desc'))
      .preload('statusHistory', (historyQuery) =>
        historyQuery
          .preload('changedByUser')
          .preload('changedByCandidate')
          .orderBy('created_at', 'asc')
          .limit(50)
      )
      .firstOrFail()

    // Définition exacte de la version à laquelle le candidat a répondu
    let formDefinition = null
    if (application.formVersionId) {
      const formVersion = await application.related('formVersion').query().first()
      formDefinition = formVersion?.definition ?? null
    }

    // Le bouton « Ajouter au vivier » se désactive si le candidat y est déjà.
    const canReadPool = await AccessScope.hasOrgPermission(user, 'talent_pool.read')
    const poolEntry = canReadPool
      ? await TalentPoolEntry.query()
          .where('organization_id', organizationId)
          .where('candidate_id', application.candidateId)
          .select('id', 'status')
          .first()
      : null

    return response.ok({
      ...application.serialize(),
      cvDocument: application.cvDocument
        ? {
            ...application.cvDocument.serialize(),
            cvParse: application.cvDocument.cvParse
              ? {
                  status: application.cvDocument.cvParse.status,
                  model: application.cvDocument.cvParse.model,
                  error: application.cvDocument.cvParse.error,
                  result: application.cvDocument.cvParse.result,
                  completedAt: application.cvDocument.cvParse.completedAt?.toISO() ?? null,
                }
              : null,
          }
        : null,
      formVersion: application.formVersionId
        ? { id: application.formVersionId, definition: formDefinition }
        : null,
      ...(canReadPool
        ? { talentPool: poolEntry ? { id: poolEntry.id, status: poolEntry.status } : null }
        : {}),
    })
  }

  /**
   * PUT /applications/:id/status
   * Change le statut d'une candidature et enregistre l'historique.
   */
  async updateStatus({ auth, params, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organizationId = user.organizationId

    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const application = await AccessScope.scopedApplication(
      user,
      String(params.id),
      'applications.pipeline'
    )
    if (!application) return response.notFound({ error: 'Application not found' })

    const payload = await request.validateUsing(updateApplicationStatusValidator)

    if (payload.status === application.status) {
      return response.unprocessableEntity({ error: 'Application is already in this status' })
    }

    if (TERMINAL_STATUSES.has(application.status)) {
      return response.unprocessableEntity({
        error: 'Application is in a terminal status and cannot be moved',
      })
    }

    const previousStatus = application.status

    application.status = payload.status
    if (payload.status === 'rejected') {
      application.rejectedAt = DateTime.now()
    }
    if (payload.status === 'hired') {
      application.hiredAt = DateTime.now()
    }
    await application.save()

    await ApplicationStatusHistory.create({
      applicationId: application.id,
      fromStatus: previousStatus,
      toStatus: payload.status,
      changedByType: 'user',
      changedByUserId: user.id,
      reason: payload.reason ?? null,
    })

    await AuditLogService.record({
      organizationId,
      actor: user,
      action: 'application.status_changed',
      resourceType: 'application',
      resourceId: application.id,
      description: `Candidature déplacée : ${previousStatus} → ${payload.status}`,
      metadata: {
        previousStatus,
        status: payload.status,
        reason: payload.reason ?? null,
        jobId: application.jobId,
      },
      request,
    })

    // Email au candidat pour les décisions importantes
    const candidate = await application.related('candidate').query().first()
    const job = await application.related('job').query().first()

    if (candidate && job) {
      if (payload.status === 'hired') {
        await Mailer.send({
          to: candidate.email,
          subject: `Bonne nouvelle concernant votre candidature : ${job.title}`,
          html: `<p>Bonjour,</p><p>Nous avons le plaisir de vous informer que votre candidature pour <strong>${job.title}</strong> a été retenue. Nous vous contacterons très rapidement pour la suite.</p>`,
          organizationId,
          applicationId: application.id,
          candidateId: candidate.id,
          type: 'offer',
        })
      } else if (payload.status === 'rejected') {
        await Mailer.send({
          to: candidate.email,
          subject: `Mise à jour de votre candidature : ${job.title}`,
          html: `<p>Bonjour,</p><p>Après examen de votre dossier, nous sommes au regret de ne pas pouvoir donner une suite favorable à votre candidature pour <strong>${job.title}</strong>. Nous vous remercions de votre intérêt et vous souhaitons pleine réussite dans vos recherches.</p>`,
          organizationId,
          applicationId: application.id,
          candidateId: candidate.id,
          type: 'application_rejected',
        })
      }
    }

    return response.ok(application)
  }

  /**
   * GET /applications/:id/documents/:documentId
   * Téléchargement sécurisé d'un document lié à une candidature de l'organisation.
   */
  async downloadDocument({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organizationId = user.organizationId

    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    // Le document doit appartenir à une candidature d'un job accessible
    const application = await AccessScope.scopedApplication(
      user,
      String(params.id),
      'applications.read'
    )

    if (!application) {
      return response.notFound({ error: 'Application not found' })
    }

    const document = await CandidateDocument.query()
      .where('id', String(params.documentId))
      .where('application_id', application.id)
      .first()

    if (!document) {
      return response.notFound({ error: 'Document not found' })
    }

    return streamCandidateDocument(response, document)
  }
}
