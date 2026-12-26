import { emailJobOptions } from '#services/email_dispatch'
import { decryptEmailSecret } from '#services/email_job_secrets'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  firstName: string | null
  encryptedVerificationUrl: string
  expiresInHours: number
}

export default class SendJobSeekerVerificationEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    const { encryptedVerificationUrl, ...payload } = this.payload
    await Mailer.sendJobSeekerVerification({
      ...payload,
      verificationUrl: decryptEmailSecret(encryptedVerificationUrl),
    })
  }
}
