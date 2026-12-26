import { emailJobOptions } from '#services/email_dispatch'
import { decryptEmailSecret } from '#services/email_job_secrets'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  candidateName: string
  jobTitle: string
  organizationName: string
  organizationId: string
  applicationId: string
  slotsCount: number
  periodStartIso: string
  periodEndIso: string
  appBaseUrl: string
  encryptedToken: string
}

export default class SendSlotRequestEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    const { encryptedToken, ...payload } = this.payload
    await Mailer.sendSlotRequest({
      ...payload,
      token: decryptEmailSecret(encryptedToken),
    })
  }
}
