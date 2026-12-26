import logger from '@adonisjs/core/services/logger'
import { exponentialBackoff } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

/** Options communes aux jobs d'envoi d'emails. */
export const emailJobOptions: JobOptions = {
  queue: 'emails',
  maxRetries: 5,
  retry: { backoff: exponentialBackoff({ baseDelay: '2s', maxDelay: '10m', jitter: true }) },
  timeout: '30s',
  failOnTimeout: false,
}

interface DispatchableEmailJob<TPayload> {
  readonly name?: string
  dispatch(payload: TPayload): { run(): Promise<unknown> }
}

/**
 * Met un email en file sans faire échouer l'action métier si la file est
 * indisponible. Le job se charge ensuite de l'envoi et de son audit.
 */
export async function dispatchEmailJob<TPayload>(
  job: DispatchableEmailJob<TPayload>,
  payload: TPayload
): Promise<void> {
  try {
    await job.dispatch(payload).run()
  } catch (error) {
    logger.error({ error, job: job.name }, 'Impossible de mettre un email en file d’attente')
  }
}
