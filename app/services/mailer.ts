import mail from '@adonisjs/mail/services/main'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import Email from '#models/email'
import {
  applicationConfirmationEmail,
  applicationStatusEmail,
  interviewAssignmentEmail,
  interviewInvitationEmail,
  interviewTexts,
  jobSeekerPasswordResetEmail,
  jobSeekerVerificationEmail,
  otpEmail,
  passwordResetEmail,
  slotRequestEmail,
  slotsConfirmationEmail,
  talentPoolNotificationEmail,
  teamInvitationEmail,
} from '#services/email_templates'

export interface SendEmailOptions {
  to: string
  subject: string
  html: string
  organizationId: string
  applicationId?: string | null
  candidateId?: string | null
  type?:
    | 'application_received'
    | 'application_rejected'
    | 'interview_invitation'
    | 'interview_reminder'
    | 'offer'
    | 'custom'
    | null
}

/**
 * Envoi d'emails avec journalisation en base (table `emails`).
 * En dev (driver json), aucun envoi réel : le contenu est journalisé.
 * Une erreur d'envoi ne fait jamais échouer la requête métier.
 */
export default class Mailer {
  /** Conservé pour compatibilité : les textes vivent dans `email_templates`. */
  static interviewTexts = interviewTexts

  static async send(options: SendEmailOptions): Promise<boolean> {
    let row: Email

    try {
      row = await Email.create({
        organizationId: options.organizationId,
        applicationId: options.applicationId ?? null,
        candidateId: options.candidateId ?? null,
        recipient: options.to,
        subject: options.subject,
        body: options.html,
        type: options.type ?? null,
        status: 'pending',
      })
    } catch (error) {
      logger.error({ error }, `Impossible de journaliser l'email destiné à ${options.to}`)
      return false
    }

    try {
      await mail.send((message) => {
        message.to(options.to).subject(options.subject).html(options.html)
      })
    } catch (error) {
      logger.error({ error }, `Échec d'envoi email à ${options.to}`)
      row.status = 'failed'
      row.failedAt = DateTime.now()
      row.error = String(error)
      try {
        await row.save()
      } catch (auditError) {
        logger.error(
          { error: auditError },
          `Impossible de journaliser l'échec d'envoi à ${options.to}`
        )
      }
      return false
    }

    row.status = 'sent'
    row.sentAt = DateTime.now()
    try {
      await row.save()
    } catch (error) {
      logger.error(
        { error },
        `Email envoyé à ${options.to}, mais son statut n'a pas pu être journalisé`
      )
    }
    return true
  }

  static async sendOtp(
    to: string,
    code: string,
    jobTitle: string,
    organizationName: string,
    organizationId: string,
    confirmationUrl: string
  ): Promise<boolean> {
    const { subject, html } = otpEmail({ code, jobTitle, organizationName, confirmationUrl })
    return this.send({ to, subject, html, organizationId, type: null })
  }

  static async sendApplicationConfirmation(
    to: string,
    candidateName: string,
    jobTitle: string,
    organizationName: string,
    organizationId: string,
    applicationId: string
  ): Promise<boolean> {
    const { subject, html } = applicationConfirmationEmail({
      candidateName,
      jobTitle,
      organizationName,
    })
    return this.send({
      to,
      subject,
      html,
      organizationId,
      applicationId,
      type: 'application_received',
    })
  }

  static async sendApplicationStatus(options: {
    to: string
    status: 'hired' | 'rejected'
    jobTitle: string
    organizationId: string
    applicationId: string
    candidateId: string
  }): Promise<boolean> {
    const { subject, html } = applicationStatusEmail({
      status: options.status,
      jobTitle: options.jobTitle,
    })
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      applicationId: options.applicationId,
      candidateId: options.candidateId,
      type: options.status === 'hired' ? 'offer' : 'application_rejected',
    })
  }

  static async sendTalentPoolNotification(options: {
    to: string
    firstName: string | null
    organizationName: string
    organizationId: string
    candidateId: string
    event: 'added' | 'removed'
    retentionMonths: number
  }): Promise<boolean> {
    const { subject, html } = talentPoolNotificationEmail({
      firstName: options.firstName,
      organizationName: options.organizationName,
      event: options.event,
      retentionMonths: options.retentionMonths,
    })
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      candidateId: options.candidateId,
      type: 'custom',
    })
  }

  static async sendInterviewInvitation(options: {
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
    confirmToken: string
  }): Promise<boolean> {
    const { subject, html } = interviewInvitationEmail(options)
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      applicationId: options.applicationId,
      type: 'interview_invitation',
    })
  }

  static async sendSlotRequest(options: {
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
    token: string
  }): Promise<boolean> {
    const { subject, html } = slotRequestEmail(options)
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      applicationId: options.applicationId,
      type: 'interview_invitation',
    })
  }

  static async sendSlotsConfirmation(options: {
    to: string
    candidateName: string
    jobTitle: string
    organizationId: string
    applicationId: string
    chosenSlotsIso: string[]
    timeZone: string
  }): Promise<boolean> {
    const { subject, html } = slotsConfirmationEmail(options)
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      applicationId: options.applicationId,
      type: 'interview_invitation',
    })
  }

  /**
   * Notifie l'interviewer qu'un entretien vient de lui être assigné (ou
   * réassigné). Distinct de l'invitation envoyée au candidat.
   */
  static async sendInterviewAssignment(options: {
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
  }): Promise<boolean> {
    const { subject, html } = interviewAssignmentEmail(options)
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      applicationId: options.applicationId,
      type: 'custom',
    })
  }

  /** Réinitialisation du mot de passe - le staff appartient toujours à une organisation. */
  static async sendPasswordReset(options: {
    to: string
    firstName: string | null
    resetUrl: string
    expiresInMinutes: number
    organizationId: string | null
  }): Promise<boolean> {
    const { subject, html } = passwordResetEmail(options)

    // `emails.organization_id` est NOT NULL ; à défaut, on envoie sans journaliser.
    if (!options.organizationId) {
      await mail.send((message) => {
        message.to(options.to).subject(subject).html(html)
      })
      return true
    }

    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      type: 'custom',
    })
  }

  /**
   * Vérification de l'adresse email d'un compte Job Seeker.
   *
   * `emails.organization_id` est NOT NULL : un candidat n'appartient à aucune
   * organisation, donc l'email part sans être journalisé dans `emails`.
   */
  static async sendJobSeekerVerification(options: {
    to: string
    firstName: string | null
    verificationUrl: string
    expiresInHours: number
  }): Promise<boolean> {
    const { subject, html } = jobSeekerVerificationEmail(options)

    try {
      await mail.send((message) => {
        message.to(options.to).subject(subject).html(html)
      })
      return true
    } catch (error) {
      logger.error({ error }, `Échec d'envoi email à ${options.to}`)
      return false
    }
  }

  /** Réinitialisation du mot de passe d'un compte Job Seeker (sans organisation). */
  static async sendJobSeekerPasswordReset(options: {
    to: string
    firstName: string | null
    resetUrl: string
    expiresInMinutes: number
  }): Promise<boolean> {
    const { subject, html } = jobSeekerPasswordResetEmail(options)

    try {
      await mail.send((message) => {
        message.to(options.to).subject(subject).html(html)
      })
      return true
    } catch (error) {
      logger.error({ error }, `Échec d'envoi email à ${options.to}`)
      return false
    }
  }

  /** Invitation d'équipe : le lien porte un jeton chiffré, valable 7 jours. */
  static async sendTeamInvitation(options: {
    to: string
    inviterName: string
    organizationName: string
    organizationId: string
    invitationUrl: string
    expiresInDays: number
  }): Promise<boolean> {
    const { subject, html } = teamInvitationEmail(options)
    return this.send({
      to: options.to,
      subject,
      html,
      organizationId: options.organizationId,
      type: 'custom',
    })
  }
}
