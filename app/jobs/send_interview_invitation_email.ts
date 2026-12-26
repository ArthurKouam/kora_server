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
  scheduledAtIso: string
  timeZone: string
  meetingOrLocation: string | null
  appBaseUrl: string
  encryptedConfirmToken: string
}

export default class SendInterviewInvitationEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    const { encryptedConfirmToken, ...payload } = this.payload
    await Mailer.sendInterviewInvitation({
      ...payload,
      confirmToken: decryptEmailSecret(encryptedConfirmToken),
    })
  }
}
