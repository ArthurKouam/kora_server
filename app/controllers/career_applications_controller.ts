import Application from '#models/application'
import Candidate from '#models/candidate'
import CandidateDocument from '#models/candidate_document'
import PendingApplication from '#models/pending_application'
import { UnsupportedFileTypeError } from '#services/file_storage'
import {
  deleteCandidateDocuments,
  deleteDocumentsFromPayload,
  storeCandidateDocument,
  storeFormFileAnswers,
  validateDocumentAnswers,
} from '#services/application_documents'
import OtpService from '#services/otp_service'
import SendApplicationConfirmationEmail from '#jobs/send_application_confirmation_email'
import SendOtpEmail from '#jobs/send_otp_email'
import { dispatchEmailJob } from '#services/email_dispatch'
import { encryptEmailSecret } from '#services/email_job_secrets'
import CvParseService from '#services/cv_parse_service'
import PlanService from '#services/plan_service'
import { validateAnswers } from '#services/form_answers_validator'
import {
  decodeApplicationConfirmationToken,
  encodeApplicationConfirmationToken,
} from '#services/application_confirmation_tokens'
import {
  careerApplicationConfirmationUrl,
  resolveCareerOrganization,
  resolvePublishedCareerJob,
} from '#services/career_service'
import { applyValidator, resendOtpValidator, verifyOtpValidator } from '#validators/career'
import type { HttpContext } from '@adonisjs/core/http'
import type { FieldDefinition } from '#types/forms'
import { DateTime } from 'luxon'

/**
 * Candidatures publiques des career pages (dépôt, vérification OTP, renvoi).
 */
export default class CareerApplicationsController {
  /**
   * POST /career/orgs/:orgSlug/jobs/:jobSlug/apply
   * Soumission publique d'une candidature (JSON ou multipart avec fichiers).
   * Ne fait jamais confiance à la validation frontend : les réponses sont
   * re-validées serveur contre la définition de la version publiée.
   */
  async apply({ params, request, response }: HttpContext) {
    // Multipart : les champs structurés arrivent en strings JSON à parser
    const isMultipart = (request.header('content-type') ?? '').includes('multipart/form-data')
    let rawData: Record<string, unknown> = { ...request.body() }

    if (isMultipart) {
      try {
        if (typeof rawData.candidate === 'string') {
          rawData.candidate = JSON.parse(rawData.candidate)
        }
        if (typeof rawData.answers === 'string') {
          rawData.answers = rawData.answers ? JSON.parse(rawData.answers) : {}
        }
      } catch {
        return response.unprocessableEntity({ error: 'Invalid payload encoding' })
      }
    }

    const payload = await request.validateUsing(applyValidator, { data: rawData })

    const organization = await resolveCareerOrganization(String(params.orgSlug))
    if (!organization) {
      return response.notFound({ error: 'Organization not found' })
    }

    const job = await resolvePublishedCareerJob(organization.id, String(params.jobSlug))
    if (!job) {
      return response.notFound({ error: 'Job not found' })
    }

    // Version publiée uniquement - jamais un draft
    let formVersion = null
    if (job.activeFormVersionId) {
      formVersion = await job.related('activeFormVersion').query().first()
      if (!formVersion || formVersion.publishedAt === null) {
        return response.unprocessableEntity({ error: 'Form is not available' })
      }
    }

    const definition = (formVersion?.definition ?? { fields: [] }) as {
      fields: FieldDefinition[]
    }
    const answers = (payload.answers ?? {}) as Record<string, unknown>

    // Candidat : dossier propre à l'organisation ciblée. Deux entreprises
    // peuvent avoir leur propre fiche pour la même personne.
    let candidate = await Candidate.query()
      .where('organization_id', organization.id)
      .whereRaw('lower(email) = ?', [payload.candidate.email.toLowerCase()])
      .first()
    if (!candidate) {
      candidate = await Candidate.create({
        organizationId: organization.id,
        email: payload.candidate.email.toLowerCase(),
        firstName: payload.candidate.firstName,
        lastName: payload.candidate.lastName,
        phone: payload.candidate.phone ?? null,
        city: payload.candidate.city ?? null,
        portfolioUrl: payload.candidate.portfolioUrl ?? null,
        source: 'career_page',
      })
    } else {
      // Complète les informations manquantes du profil existant, sans écraser
      // ce qu'une candidature précédente a déjà renseigné.
      candidate.firstName = candidate.firstName ?? payload.candidate.firstName
      candidate.lastName = candidate.lastName ?? payload.candidate.lastName
      candidate.phone = candidate.phone ?? payload.candidate.phone ?? null
      candidate.city = candidate.city ?? payload.candidate.city ?? null
      candidate.portfolioUrl = candidate.portfolioUrl ?? payload.candidate.portfolioUrl ?? null
      await candidate.save()
    }

    // Un seul dossier par offre et par candidat (contrainte unique en base aussi)
    const existing = await Application.query()
      .where('job_id', job.id)
      .where('candidate_id', candidate.id)
      .first()

    if (existing) {
      return response.conflict({
        error: 'Vous avez déjà postulé à cette offre.',
      })
    }

    // Upload des fichiers reçus en multipart → FileStorage → candidate_documents.
    // Les documents créés sont injectés dans `answers` avant validation.
    const uploadedDocumentIds: string[] = []
    let cvDocumentId: string | null = null

    if (isMultipart) {
      const cvFile = request.file('cv', {
        size: '10mb',
        extnames: ['pdf', 'doc', 'docx', 'odt', 'rtf'],
      })
      if (cvFile && !cvFile.isValid) {
        return response.unprocessableEntity({
          errors: { cv: 'Fichier CV invalide ou trop volumineux.' },
        })
      }
      if (cvFile?.isValid) {
        try {
          const document = await storeCandidateDocument({
            candidateId: candidate.id,
            file: cvFile,
            folder: 'cvs',
            type: 'cv',
          })
          cvDocumentId = document.id
          uploadedDocumentIds.push(document.id)
          // Répartition automatique : trier une analyse sur le CV si
          // l'entreprise a la capacité (hash + relecture + préfill).
          if (await PlanService.hasFeature(organization, 'cvParsing')) {
            await CvParseService.start(document.id)
          }
        } catch (error) {
          if (!(error instanceof UnsupportedFileTypeError)) throw error
          await deleteCandidateDocuments(uploadedDocumentIds)
          return response.unprocessableEntity({
            errors: { cv: 'Le contenu du fichier CV ne correspond pas à un format autorisé.' },
          })
        }
      }

      const stored = await storeFormFileAnswers({
        request,
        definition,
        candidateId: candidate.id,
        answers,
        uploadedDocumentIds,
      })
      if (!stored.ok) {
        await deleteCandidateDocuments(uploadedDocumentIds)
        return response.unprocessableEntity({ errors: stored.errors })
      }
    }

    // Validation des réponses contre la définition (allowlist stricte)
    const result = validateAnswers(definition, answers)
    if (!result.valid) {
      // Nettoie les fichiers déjà stockés si la validation échoue
      await deleteCandidateDocuments(uploadedDocumentIds)
      return response.unprocessableEntity({ errors: result.errors })
    }

    // Vérification des fichiers référencés : existence + appartenance + non-utilisés
    const documentErrors = await validateDocumentAnswers(definition, answers, candidate.id)
    if (documentErrors) {
      await deleteCandidateDocuments(uploadedDocumentIds)
      return response.unprocessableEntity({ errors: documentErrors })
    }

    // ─── Phase OTP : la candidature reste PENDING jusqu'à vérification email ───

    // Cas C : une tentative en attente existe pour ce couple email + job → on la réutilise
    let pending = await PendingApplication.query()
      .where('email', payload.candidate.email.toLowerCase())
      .where('job_id', job.id)
      .where('status', 'pending')
      .first()

    if (pending && pending.expiresAt <= DateTime.now()) {
      // Cas D : tentative expirée → recyclée.
      // Les fichiers de l'ancienne tentative deviennent inatteignables une fois le
      // payload écrasé : on les supprime ici plutôt que de laisser le job de
      // nettoyage les ramasser.
      await deleteDocumentsFromPayload(pending.payload)
      pending.status = 'expired'
      await pending.save()
      pending = null
    }

    const pendingPayload = {
      answers,
      coverLetter: payload.coverLetter ?? null,
      cvDocumentId,
      documentIds: uploadedDocumentIds,
    }

    if (pending) {
      // Cas C : le payload précédent est écrasé. Ses documents deviennent
      // inatteignables - on les supprime, sinon chaque resoumission du même email
      // laisse une copie orpheline de chaque fichier sur le disque.
      await deleteDocumentsFromPayload(pending.payload, uploadedDocumentIds)
      pending.candidateId = candidate.id
      pending.formVersionId = formVersion?.id ?? null
      pending.payload = pendingPayload
      pending.expiresAt = DateTime.now().plus({ minutes: 60 })
      await pending.save()
    } else {
      pending = await PendingApplication.create({
        email: payload.candidate.email.toLowerCase(),
        jobId: job.id,
        candidateId: candidate.id,
        formVersionId: formVersion?.id ?? null,
        payload: pendingPayload as never,
        status: 'pending',
        expiresAt: DateTime.now().plus({ minutes: 60 }),
      })
    }

    // Envoi du code OTP
    let code: string
    try {
      code = await OtpService.request(payload.candidate.email, 'application_otp')
    } catch (error) {
      if ((error as Error).message === 'OTP_RATE_LIMITED') {
        return response.tooManyRequests({
          error: 'Trop de demandes de vérification. Réessayez dans quelques minutes.',
        })
      }
      throw error
    }
    const confirmationToken = encodeApplicationConfirmationToken(
      pending.id,
      pending.expiresAt.toMillis()
    )
    const confirmationUrl = careerApplicationConfirmationUrl(organization, job, confirmationToken)

    await dispatchEmailJob(SendOtpEmail, {
      to: payload.candidate.email,
      encryptedCode: encryptEmailSecret(code),
      jobTitle: job.title,
      organizationName: organization.name,
      organizationId: job.organizationId,
      encryptedConfirmationUrl: encryptEmailSecret(confirmationUrl),
    })

    return response.accepted({
      confirmationToken,
      expiresAt: pending.expiresAt,
      message:
        'Un code de vérification a été envoyé par email. La candidature sera confirmée après saisie du code.',
    })
  }

  /**
   * POST /career/orgs/:orgSlug/jobs/:jobSlug/verify
   * Vérifie l'OTP puis crée DÉFINITIVEMENT la candidature (idempotent).
   *
   * L'identifiant de la candidature en attente circule sous forme de jeton
   * signé : il porte l'id ET la date d'expiration, donc un candidat ne peut ni
   * énumérer les candidatures en cours des autres, ni prolonger une invitation
   * expirée en rejouant un ancien lien.
   */
  async verify({ params, request, response }: HttpContext) {
    const { token, code } = await request.validateUsing(verifyOtpValidator)

    const pendingId = decodeApplicationConfirmationToken(token)
    if (!pendingId) {
      return response.unprocessableEntity({ error: 'Confirmation link is invalid or expired.' })
    }

    const organization = await resolveCareerOrganization(String(params.orgSlug))
    if (!organization) {
      return response.notFound({ error: 'Organization not found' })
    }

    const job = await resolvePublishedCareerJob(organization.id, String(params.jobSlug))
    if (!job) {
      return response.notFound({ error: 'Job not found' })
    }

    const pending = await PendingApplication.query()
      .where('id', pendingId)
      .where('job_id', job.id)
      .where('status', 'pending')
      .first()

    if (!pending) {
      return response.notFound({ error: 'Pending application not found' })
    }

    if (pending.expiresAt <= DateTime.now()) {
      pending.status = 'expired'
      await pending.save()
      return response.gone({ error: 'Verification expired. Please apply again.' })
    }

    // Vérification du code (tentatives limitées, usage unique)
    const otpResult = await OtpService.verify(pending.email, String(code), 'application_otp')
    if (!otpResult.ok) {
      if (otpResult.reason === 'too_many_attempts') {
        return response.tooManyRequests({
          error: 'Trop de tentatives. Demandez un nouveau code.',
        })
      }
      return response.unprocessableEntity({
        error:
          otpResult.reason === 'expired'
            ? 'Ce code a expiré. Demandez un nouveau code.'
            : 'Code incorrect.',
      })
    }

    const payload = pending.payload as {
      answers: Record<string, unknown>
      coverLetter: string | null
      cvDocumentId: string | null
      documentIds: string[]
    }

    // L'organisation est déjà résolue et scopingée : pas de relecture nécessaire.
    const organizationName = organization.name

    // Transaction : création finale idempotente
    // `created=false` signifie qu'une candidature valide existait déjà (Cas B)
    const outcome = await Application.transaction(async (trx) => {
      const candidate = await Candidate.query({ client: trx })
        .where('organization_id', job.organizationId)
        .whereRaw('lower(email) = ?', [pending!.email.toLowerCase()])
        .first()

      if (!candidate) {
        return { error: 'candidate_missing' as const }
      }

      const existing = await Application.query({ client: trx })
        .where('job_id', job.id)
        .where('candidate_id', candidate.id)
        .first()

      if (existing) {
        // Cas B / idempotence : une seule candidature valide par couple job+candidat
        pending!.status = 'consumed'
        pending!.candidateId = candidate.id
        await pending!.save()
        return { created: false as const, application: existing }
      }

      const created = await Application.create(
        {
          jobId: job.id,
          candidateId: candidate.id,
          status: 'new',
          source: 'career_page',
          coverLetter: payload.coverLetter ?? null,
          cvDocumentId: payload.cvDocumentId ?? null,
          appliedAt: DateTime.now(),
          formVersionId: pending!.formVersionId,
          answers: payload.answers ?? {},
        },
        { client: trx }
      )

      const docIds = [
        ...(payload.documentIds ?? []),
        ...(payload.cvDocumentId ? [payload.cvDocumentId] : []),
      ]
      if (docIds.length > 0) {
        await CandidateDocument.query({ client: trx })
          .whereIn('id', docIds)
          .update({ applicationId: created.id })
      }

      pending!.status = 'consumed'
      pending!.candidateId = candidate.id
      await pending!.save()

      return { created: true as const, application: created }
    })

    if ('error' in outcome) {
      return response.unprocessableEntity({
        error: 'Candidate record not found. Please apply again.',
      })
    }

    if (!outcome.created) {
      return response.conflict({ error: 'Vous avez déjà postulé à cette offre.' })
    }

    const candidate = await Candidate.query()
      .where('organization_id', job.organizationId)
      .whereRaw('lower(email) = ?', [pending.email.toLowerCase()])
      .first()

    await dispatchEmailJob(SendApplicationConfirmationEmail, {
      to: pending.email,
      candidateName:
        `${candidate?.firstName ?? ''} ${candidate?.lastName ?? ''}`.trim() || 'candidat',
      jobTitle: job.title,
      organizationName,
      organizationId: job.organizationId,
      applicationId: outcome.application.id,
    })

    return response.created({
      id: outcome.application.id,
      status: outcome.application.status,
      appliedAt: outcome.application.appliedAt,
    })
  }

  /**
   * POST /career/orgs/:orgSlug/jobs/:jobSlug/verify/resend
   * Renvoie un nouveau code OTP pour une candidature en attente.
   *
   * Un nouveau jeton est émis à chaque renvoi, donc un lien reçu par mail
   * devient inutilisable dès qu'un nouveau code est demandé.
   */
  async resendOtp({ params, request, response }: HttpContext) {
    const { token } = await request.validateUsing(resendOtpValidator)

    const pendingId = decodeApplicationConfirmationToken(token)
    if (!pendingId) {
      return response.unprocessableEntity({ error: 'Confirmation link is invalid or expired.' })
    }

    const organization = await resolveCareerOrganization(String(params.orgSlug))
    if (!organization) {
      return response.notFound({ error: 'Organization not found' })
    }

    const job = await resolvePublishedCareerJob(organization.id, String(params.jobSlug))
    if (!job) {
      return response.notFound({ error: 'Job not found' })
    }

    const pending = await PendingApplication.query()
      .where('id', pendingId)
      .where('job_id', job.id)
      .first()

    if (!pending) {
      return response.notFound({ error: 'Pending application not found' })
    }

    if (pending.status === 'consumed') {
      return response.conflict({ error: 'Cette candidature est déjà confirmée.' })
    }

    if (pending.status !== 'pending') {
      return response.gone({ error: 'Verification expired. Please apply again.' })
    }

    if (pending.expiresAt <= DateTime.now()) {
      pending.status = 'expired'
      await pending.save()
      return response.gone({ error: 'Verification expired. Please apply again.' })
    }

    let code: string
    try {
      code = await OtpService.request(pending.email, 'application_otp')
    } catch (error) {
      if ((error as Error).message === 'OTP_RATE_LIMITED') {
        return response.tooManyRequests({
          error: 'Trop de demandes de vérification. Réessayez dans quelques minutes.',
        })
      }
      throw error
    }

    const confirmationToken = encodeApplicationConfirmationToken(
      pending.id,
      pending.expiresAt.toMillis()
    )
    const confirmationUrl = careerApplicationConfirmationUrl(organization, job, confirmationToken)

    await dispatchEmailJob(SendOtpEmail, {
      to: pending.email,
      encryptedCode: encryptEmailSecret(code),
      jobTitle: job.title,
      organizationName: organization.name,
      organizationId: job.organizationId,
      encryptedConfirmationUrl: encryptEmailSecret(confirmationUrl),
    })

    return response.accepted({
      confirmationToken,
      expiresAt: pending.expiresAt,
      message: 'Un nouveau code de vérification a été envoyé par email.',
    })
  }
}
