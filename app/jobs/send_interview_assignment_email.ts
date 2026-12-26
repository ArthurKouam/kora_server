import { emailJobOptions } from '#services/email_dispatch'
import Mailer from '#services/mailer'
import { Job } from '@adonisjs/queue'
import type { JobOptions } from '@adonisjs/queue/types'

export interface Payload {
  to: string
  interviewerFirstName: string | null
  candidateName: string
  jobTitle: string
  organizationName: string
  organizationId: string
  applicationId: string
  scheduledAtIso: string
  timeZone: string
  meetingOrLocation: string | null
  appBaseUrl: string
}

export default class SendInterviewAssignmentEmail extends Job<Payload> {
  static options: JobOptions = emailJobOptions

  async execute() {
    await Mailer.sendInterviewAssignment(this.payload)
  }
}
