import { emailJobOptions } from '#services/email_dispatch'
import { decryptEmailSecret } from '#services/email_job_secrets'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  encryptedCode: string
  jobTitle: string
  organizationName: string
  organizationId: string
  encryptedConfirmationUrl: string
}

export default class SendOtpEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    const { to, jobTitle, organizationName, organizationId } = this.payload
    const code = decryptEmailSecret(this.payload.encryptedCode)
    const confirmationUrl = decryptEmailSecret(this.payload.encryptedConfirmationUrl)

    await Mailer.sendOtp(to, code, jobTitle, organizationName, organizationId, confirmationUrl)
  }
}
