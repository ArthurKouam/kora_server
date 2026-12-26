import type { MultipartFile } from '@adonisjs/core/bodyparser'
import CandidateDocument from '#models/candidate_document'
import FileStorage, { UnsupportedFileTypeError } from '#services/file_storage'
import type { FieldDefinition } from '#types/forms'

const APPLICATION_FILE_EXTNAMES = ['pdf', 'doc', 'docx', 'odt', 'rtf', 'jpg', 'jpeg', 'png', 'webp']

export async function storeCandidateDocument(options: {
  candidateId: string
  file: MultipartFile
  folder: 'cvs' | 'application-documents'
  type: 'cv' | 'other'
  allowedMimeTypes?: string[]
}): Promise<CandidateDocument> {
  const stored = await FileStorage.store(options.file, options.folder, {
    allowedMimeTypes: options.allowedMimeTypes,
  })
  return CandidateDocument.create({
    candidateId: options.candidateId,
    type: options.type,
    name: stored.name,
    filePath: stored.key,
    mimeType: stored.mimeType,
    fileSize: stored.size,
  })
}

export async function deleteCandidateDocument(id: string): Promise<void> {
  const document = await CandidateDocument.find(id)
  if (!document) return
  await FileStorage.delete(document.filePath).catch(() => {})
  await document.delete()
}

export async function deleteCandidateDocuments(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => deleteCandidateDocument(id)))
}

/** Supprime les documents référencés par un payload de candidature en attente. */
export async function deleteDocumentsFromPayload(
  payload: unknown,
  keep: string[] = []
): Promise<void> {
  const data = (payload ?? {}) as {
    documentIds?: string[]
    cvDocumentId?: string | null
  }
  const kept = new Set(keep)
  const ids = [
    ...(data.documentIds ?? []),
    ...(data.cvDocumentId ? [data.cvDocumentId] : []),
  ].filter((id) => !kept.has(id))
  await deleteCandidateDocuments(ids)
}

/**
 * Stocke les fichiers des champs dynamiques d'un formulaire et injecte leurs
 * références dans `answers`. En cas d'échec, l'appelant nettoie les documents
 * déjà ajoutés à `uploadedDocumentIds`.
 */
export async function storeFormFileAnswers(options: {
  request: {
    file: (
      name: string,
      config: { size: string; extnames: string[] }
    ) => MultipartFile | null | undefined
  }
  definition: { fields: FieldDefinition[] }
  candidateId: string
  answers: Record<string, unknown>
  uploadedDocumentIds: string[]
}): Promise<{ ok: true } | { ok: false; errors: Record<string, string> }> {
  for (const field of options.definition.fields) {
    if (field.type !== 'file') continue
    const file = options.request.file(`file_${field.id}`, {
      size: '10mb',
      extnames: APPLICATION_FILE_EXTNAMES,
    })
    if (!file) continue
    if (!file.isValid) {
      return {
        ok: false,
        errors: { [field.id]: 'Fichier invalide ou trop volumineux.' },
      }
    }
    try {
      const document = await storeCandidateDocument({
        candidateId: options.candidateId,
        file,
        folder: 'application-documents',
        type: 'other',
        allowedMimeTypes: field.config?.accept,
      })
      options.answers[field.id] = { documentId: document.id }
      options.uploadedDocumentIds.push(document.id)
    } catch (error) {
      if (!(error instanceof UnsupportedFileTypeError)) throw error
      return {
        ok: false,
        errors: {
          [field.id]: 'Le contenu du fichier ne correspond pas à un format autorisé.',
        },
      }
    }
  }
  return { ok: true }
}

/**
 * Vérifie les documents référencés par les réponses : existence, appartenance
 * au candidat et absence de réutilisation sur une autre candidature.
 */
export async function validateDocumentAnswers(
  definition: { fields: FieldDefinition[] },
  answers: Record<string, unknown>,
  candidateId: string
): Promise<Record<string, string> | null> {
  for (const field of definition.fields) {
    if (field.type !== 'file') continue
    const answer = answers[field.id] as { documentId?: string } | undefined
    if (!answer?.documentId) continue

    const document = await CandidateDocument.findBy('id', answer.documentId)
    if (!document || document.candidateId !== candidateId || document.applicationId !== null) {
      return { [field.id]: 'Fichier invalide.' }
    }
  }
  return null
}
