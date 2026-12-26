import { emailJobOptions } from '#services/email_dispatch'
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
}

export default class SendApplicationConfirmationEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    const { to, candidateName, jobTitle, organizationName, organizationId, applicationId } =
      this.payload
    await Mailer.sendApplicationConfirmation(
      to,
      candidateName,
      jobTitle,
      organizationName,
      organizationId,
      applicationId
    )
  }
}
