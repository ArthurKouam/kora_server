import type { HttpContext } from '@adonisjs/core/http'
import Candidate from '#models/candidate'
import CandidateDocument from '#models/candidate_document'
import CvParse from '#models/cv_parse'
import Organization from '#models/organization'
import User from '#models/user'
import FileStorage, { UnsupportedFileTypeError } from '#services/file_storage'
import CvParseService from '#services/cv_parse_service'
import type { CvParseResult } from '#services/cv_parser_service'
import { cvParseApplyValidator } from '#validators/cv_parse'

const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
]

const TERMINAL_STATUSES = ['completed', 'unsupported', 'failed'] as const

/** DTO minimal pour les payloads de l'API. */
function serializeParse(document: CandidateDocument, parse: CvParse | null) {
  if (!parse) {
    return {
      documentId: document.id,
      status: 'pending' as const,
      model: null,
      error: null,
      result: null,
      completedAt: null,
      updatedAt: null,
    }
  }
  return {
    documentId: document.id,
    status: parse.status,
    model: parse.model,
    error: parse.error,
    result: parse.result,
    completedAt: parse.completedAt?.toISO() ?? null,
    updatedAt: parse.updatedAt?.toISO() ?? null,
  }
}

export default class CandidateDocumentsController {
  private async requireOrganization(user: User): Promise<Organization | null> {
    if (!user.organizationId) return null
    return Organization.find(user.organizationId)
  }

  private async loadDocument(
    organizationId: string,
    candidateId: string,
    documentId: string
  ): Promise<CandidateDocument> {
    return CandidateDocument.query()
      .where('id', documentId)
      .where('candidate_id', candidateId)
      .whereHas('candidate', (query) => query.where('organization_id', organizationId))
      .firstOrFail()
  }

  /** POST /dashboard/candidates/:id/documents — téléverse un CV d'un candidat existant. */
  async store({ auth, params, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organization = await this.requireOrganization(user)
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const candidate = await Candidate.query()
      .where('id', params.id)
      .where('organization_id', organization.id)
      .firstOrFail()

    const file = request.file('cv', { size: '10mb', extnames: ['pdf', 'doc', 'docx', 'odt', 'rtf'] })
    if (!file) {
      return response.unprocessableEntity({ errors: { cv: 'Aucun fichier reçu.' } })
    }
    if (!file.isValid) {
      return response.unprocessableEntity({
        errors: { cv: 'Fichier invalide ou trop volumineux (10 Mo maximum).' },
      })
    }

    let document: CandidateDocument
    try {
      const stored = await FileStorage.store(file, 'cvs', { allowedMimeTypes: ALLOWED_MIME_TYPES })
      document = await CandidateDocument.create({
        candidateId: candidate.id,
        type: 'cv',
        name: stored.name,
        filePath: stored.key,
        mimeType: stored.mimeType,
        fileSize: stored.size,
      })
    } catch (error) {
      if (error instanceof UnsupportedFileTypeError) {
        return response.unprocessableEntity({
          errors: { cv: 'Le contenu du fichier ne correspond pas à un format autorisé.' },
        })
      }
      throw error
    }

    const outcome = await CvParseService.start(document.id)
    return response.created({
      document: document.serialize(),
      parse: serializeParse(document, outcome.parse),
    })
  }

  /** GET /dashboard/candidates/:id/documents/:documentId/parse — statut de l'analyse. */
  async getParse({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organization = await this.requireOrganization(user)
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const document = await this.loadDocument(
      organization.id,
      String(params.id),
      String(params.documentId)
    )
    const parse = document.cvParseId ? await CvParse.findBy('id', document.cvParseId) : null

    return response.ok({
      documentId: document.id,
      ...(parse ? serializeParse(document, parse) : { status: 'idle' as const }),
    })
  }

  /** POST /dashboard/candidates/:id/documents/:documentId/parse — (re)déclenche l'analyse. */
  async parse({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organization = await this.requireOrganization(user)
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const document = await this.loadDocument(
      organization.id,
      String(params.id),
      String(params.documentId)
    )
    const outcome = await CvParseService.start(document.id)

    const body = serializeParse(document, outcome.parse)
    if ((TERMINAL_STATUSES as readonly string[]).includes(body.status)) {
      return response.ok(body)
    }
    return response.accepted(body)
  }

  /** POST /dashboard/candidates/:id/documents/:documentId/parse/apply — applique un résultat revisité. */
  async applyParsedData({ auth, params, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organization = await this.requireOrganization(user)
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const candidate = await Candidate.query()
      .where('id', params.id)
      .where('organization_id', organization.id)
      .firstOrFail()
    await this.loadDocument(organization.id, candidate.id, String(params.documentId))

    const payload = await request.validateUsing(cvParseApplyValidator)

    await CvParseService.applyResult(candidate.id, payload.result as CvParseResult)

    return response.ok({
      applied: true,
      appliedAt: candidate.updatedAt?.toISO() ?? null,
    })
  }
}
