import { emailJobOptions } from '#services/email_dispatch'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  status: 'hired' | 'rejected'
  jobTitle: string
  organizationId: string
  applicationId: string
  candidateId: string
}

export default class SendApplicationStatusEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    await Mailer.sendApplicationStatus(this.payload)
  }
}
