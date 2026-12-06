import { Job, exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'
import CvParseService from '#services/cv_parse_service'

interface Payload {
  documentId: string
  parseId?: string
}

/** Extraction de texte (PDF/DOCX) + appel provider OpenAI-compatible. */
export default class ParseCandidateDocument extends Job<Payload> {
  static options: JobOptions = {
    queue: 'maintenance',
    maxRetries: 3,
    retry: { backoff: exponentialBackoff({ baseDelay: '5s', maxDelay: '30s', jitter: true }) },
    timeout: '120s',
    failOnTimeout: false,
  }

  async execute() {
    await CvParseService.run(this.payload.documentId)
  }
}
