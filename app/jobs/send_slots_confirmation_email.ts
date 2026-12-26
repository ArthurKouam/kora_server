import { emailJobOptions } from '#services/email_dispatch'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  candidateName: string
  jobTitle: string
  organizationId: string
  applicationId: string
  chosenSlotsIso: string[]
  timeZone: string
}

export default class SendSlotsConfirmationEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    await Mailer.sendSlotsConfirmation(this.payload)
  }
}
