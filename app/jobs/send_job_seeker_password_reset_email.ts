import { emailJobOptions } from '#services/email_dispatch'
import { decryptEmailSecret } from '#services/email_job_secrets'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  firstName: string | null
  encryptedResetUrl: string
  expiresInMinutes: number
}

export default class SendJobSeekerPasswordResetEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    const { encryptedResetUrl, ...payload } = this.payload
    await Mailer.sendJobSeekerPasswordReset({
      ...payload,
      resetUrl: decryptEmailSecret(encryptedResetUrl),
    })
  }
}
