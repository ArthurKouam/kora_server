import { emailJobOptions } from '#services/email_dispatch'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  firstName: string | null
  organizationName: string
  organizationId: string
  candidateId: string
  event: 'added' | 'removed'
  retentionMonths: number
}

export default class SendTalentPoolNotificationEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    await Mailer.sendTalentPoolNotification(this.payload)
  }
}
