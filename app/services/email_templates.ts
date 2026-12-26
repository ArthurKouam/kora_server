import { escapeHtml, safeHeader } from '#services/email_utils'

/** Enveloppe HTML commune à tous les emails transactionnels. */
export function emailLayout(content: string): string {
  return `
<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
  <div style="font-size: 18px; font-weight: 700; margin-bottom: 16px;">Korahire.</div>
  ${content}
  <p style="margin-top: 32px; font-size: 12px; color: #888;">Cet email a été envoyé par Korahire.</p>
</div>`
}

interface ButtonOptions {
  background?: string
  color?: string
  marginRight?: boolean
}

function emailButton(url: string, label: string, options: ButtonOptions = {}): string {
  const background = options.background ?? '#2563eb'
  const color = options.color ?? '#fff'
  const margin = options.marginRight ? 'margin-right:8px;' : ''
  return `<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 20px;background:${background};color:${color};border-radius:6px;text-decoration:none;${margin}">${escapeHtml(label)}</a>`
}

// NB : "weekday" ne peut pas être combiné avec "dateStyle" (Intl lève une
// TypeError) - les options individuelles donnent "lundi 14 septembre 2026 à 14:00".
export function formatInterviewDate(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString('fr-FR', {
    timeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * ── TEXTES DES EMAILS ENTRETIENS ──────────────────────────────────────
 * Modifiez uniquement les chaînes ci-dessous pour ajuster le contenu.
 */
export const interviewTexts = {
  invitationSubject: (jobTitle: string) => `Invitation à un entretien : ${jobTitle}`,
  invitationBody: (
    candidateName: string,
    jobTitle: string,
    organizationName: string,
    whenLabel: string,
    confirmUrl: string,
    declineUrl: string
  ) => `
<h2>Invitation à un entretien</h2>
<p>Bonjour ${escapeHtml(candidateName)},</p>
<p>Nous sommes heureux de vous inviter à un entretien pour le poste
<strong>${escapeHtml(jobTitle)}</strong> chez <strong>${escapeHtml(organizationName)}</strong>.</p>
<p><strong>Date et heure :</strong> ${escapeHtml(whenLabel)}</p>
<p>Merci de nous confirmer votre présence en cliquant sur l'un des boutons ci-dessous :</p>
<p>
  ${emailButton(confirmUrl, 'Confirmer ma présence', { background: '#16a34a', marginRight: true })}
  ${emailButton(declineUrl, 'Je ne peux pas venir', { background: '#e5e7eb', color: '#374151' })}
</p>`,
  slotRequestSubject: (jobTitle: string) => `Choisissez vos créneaux d'entretien : ${jobTitle}`,
  slotRequestBody: (
    candidateName: string,
    jobTitle: string,
    organizationName: string,
    slotsCount: number,
    _periodLabel: string,
    pickUrl: string
  ) => `
<h2>Choisissez vos créneaux d'entretien</h2>
<p>Bonjour ${escapeHtml(candidateName)},</p>
<p>Dans le cadre de votre candidature pour le poste <strong>${escapeHtml(jobTitle)}</strong> chez
<strong>${escapeHtml(organizationName)}</strong>, nous vous invitons à choisir <strong>${slotsCount} créneau(x)</strong>
pour votre entretien.</p>
<p>${emailButton(pickUrl, 'Choisir mes créneaux')}</p>`,
  slotsChosenSubject: (jobTitle: string) => `Créneaux confirmés : ${jobTitle}`,
  slotsChosenBody: (candidateName: string, jobTitle: string, slotsHtml: string) => `
<h2>Vos créneaux sont confirmés</h2>
<p>Bonjour ${escapeHtml(candidateName)},</p>
<p>Votre entretien pour le poste <strong>${escapeHtml(jobTitle)}</strong> est planifié :</p>
${slotsHtml}`,
}

export function otpEmail(options: {
  code: string
  jobTitle: string
  organizationName: string
  confirmationUrl: string
}): { subject: string; html: string } {
  const html = emailLayout(`
<h2>Vérifiez votre adresse email</h2>
<p>Voici votre code de vérification pour confirmer votre candidature au poste
<strong>${escapeHtml(options.jobTitle)}</strong> chez <strong>${escapeHtml(options.organizationName)}</strong> :</p>
<p style="font-size: 28px; letter-spacing: 8px; font-weight: 700;">${escapeHtml(options.code)}</p>
<p>${emailButton(options.confirmationUrl, 'Ouvrir ma confirmation')}</p>
<p>Ouvrez ce lien pour saisir votre code. La candidature ne sera confirmée qu'après validation du code OTP.</p>
<p>Ce code expire dans 10 minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.</p>
`)
  return {
    subject: safeHeader(`Votre code de vérification - ${options.jobTitle}`),
    html,
  }
}

export function applicationConfirmationEmail(options: {
  candidateName: string
  jobTitle: string
  organizationName: string
}): { subject: string; html: string } {
  const html = emailLayout(`
<h2>Candidature confirmée</h2>
<p>Bonjour ${escapeHtml(options.candidateName)},</p>
<p>Votre candidature pour le poste <strong>${escapeHtml(options.jobTitle)}</strong> chez
<strong>${escapeHtml(options.organizationName)}</strong> a bien été enregistrée.</p>
<p>L'équipe recrutement reviendra vers vous dès qu'elle aura étudié votre dossier.</p>
`)
  return {
    subject: safeHeader(`Candidature confirmée : ${options.jobTitle}`),
    html,
  }
}

export function interviewInvitationEmail(options: {
  candidateName: string
  jobTitle: string
  organizationName: string
  scheduledAtIso: string
  timeZone: string
  meetingOrLocation: string | null
  appBaseUrl: string
  confirmToken: string
}): { subject: string; html: string } {
  const t = interviewTexts
  const when = formatInterviewDate(options.scheduledAtIso, options.timeZone)
  const base = `${options.appBaseUrl}/entretien/${options.confirmToken}`
  const whenLabel = when + (options.meetingOrLocation ? ` · ${options.meetingOrLocation}` : '')
  return {
    subject: safeHeader(t.invitationSubject(options.jobTitle)),
    html: t.invitationBody(
      options.candidateName,
      options.jobTitle,
      options.organizationName,
      whenLabel,
      `${base}?decision=confirmed`,
      `${base}?decision=declined`
    ),
  }
}

export function slotRequestEmail(options: {
  candidateName: string
  jobTitle: string
  organizationName: string
  slotsCount: number
  periodStartIso: string
  periodEndIso: string
  appBaseUrl: string
  token: string
}): { subject: string; html: string } {
  const t = interviewTexts
  const start = new Date(options.periodStartIso).toLocaleDateString('fr-FR', { dateStyle: 'long' })
  const end = new Date(options.periodEndIso).toLocaleDateString('fr-FR', { dateStyle: 'long' })
  const period = `le ${start} et le ${end}`
  return {
    subject: safeHeader(t.slotRequestSubject(options.jobTitle)),
    html: t.slotRequestBody(
      options.candidateName,
      options.jobTitle,
      options.organizationName,
      options.slotsCount,
      period,
      `${options.appBaseUrl}/entretien/${options.token}`
    ),
  }
}

export function slotsConfirmationEmail(options: {
  candidateName: string
  jobTitle: string
  chosenSlotsIso: string[]
  timeZone: string
}): { subject: string; html: string } {
  const t = interviewTexts
  const slotsHtml = `<ul>${options.chosenSlotsIso
    .map((slot) => `<li>${escapeHtml(formatInterviewDate(slot, options.timeZone))}</li>`)
    .join('')}</ul>`
  return {
    subject: safeHeader(t.slotsChosenSubject(options.jobTitle)),
    html: t.slotsChosenBody(options.candidateName, options.jobTitle, slotsHtml),
  }
}

/** Notifie l'interviewer qu'un entretien vient de lui être assigné (ou réassigné). */
export function interviewAssignmentEmail(options: {
  interviewerFirstName: string | null
  candidateName: string
  jobTitle: string
  organizationName: string
  applicationId: string
  scheduledAtIso: string
  timeZone: string
  meetingOrLocation: string | null
  appBaseUrl: string
}): { subject: string; html: string } {
  const when = formatInterviewDate(options.scheduledAtIso, options.timeZone)
  const greeting = options.interviewerFirstName
    ? `Bonjour ${options.interviewerFirstName},`
    : 'Bonjour,'
  const link = `${options.appBaseUrl}/applications/${options.applicationId}`
  const html = emailLayout(`
<h2>Un entretien vous a été assigné</h2>
<p>${escapeHtml(greeting)}</p>
<p>Vous êtes interviewer pour l'entretien de <strong>${escapeHtml(options.candidateName)}</strong>
pour le poste <strong>${escapeHtml(options.jobTitle)}</strong> chez <strong>${escapeHtml(options.organizationName)}</strong>.</p>
<p><strong>${escapeHtml(when)}</strong>${options.meetingOrLocation ? ` · ${escapeHtml(options.meetingOrLocation)}` : ''}</p>
<p>${emailButton(link, 'Voir la candidature')}</p>
`)
  return {
    subject: safeHeader(`Entretien assigné : ${options.jobTitle}`),
    html,
  }
}

export function passwordResetEmail(options: {
  firstName: string | null
  resetUrl: string
  expiresInMinutes: number
}): { subject: string; html: string } {
  const greeting = options.firstName ? `Bonjour ${options.firstName},` : 'Bonjour,'
  const html = emailLayout(`
<h2>Réinitialisation de votre mot de passe</h2>
<p>${escapeHtml(greeting)}</p>
<p>Une réinitialisation a été demandée pour votre compte KoraHire. Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe :</p>
<p>
  <a href="${escapeHtml(options.resetUrl)}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#fff;border-radius:6px;text-decoration:none;margin:8px 0;">
    Réinitialiser mon mot de passe
  </a>
</p>
<p style="color:#64748b;font-size:13px">
  Ce lien expire dans ${options.expiresInMinutes} minutes et ne peut être utilisé qu'une seule fois.
  Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe actuel reste valable.
</p>
`)
  return { subject: 'Réinitialisation de votre mot de passe', html }
}

export function jobSeekerVerificationEmail(options: {
  firstName: string | null
  verificationUrl: string
  expiresInHours: number
}): { subject: string; html: string } {
  const greeting = options.firstName ? `Bonjour ${options.firstName},` : 'Bonjour,'
  const html = emailLayout(`
<h2>Confirmez votre adresse email</h2>
<p>${escapeHtml(greeting)}</p>
<p>Bienvenue sur votre espace candidat KoraHire. Confirmez votre adresse email pour pouvoir postuler aux offres :</p>
<p>
  <a href="${escapeHtml(options.verificationUrl)}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#fff;border-radius:6px;text-decoration:none;margin:8px 0;">
    Confirmer mon adresse
  </a>
</p>
<p style="color:#64748b;font-size:13px">
  Ce lien expire dans ${options.expiresInHours} heures et ne peut être utilisé qu'une seule fois.
  Si vous n'êtes pas à l'origine de cette inscription, ignorez cet email.
</p>
`)
  return { subject: 'Confirmez votre adresse email · KoraHire', html }
}

export function jobSeekerPasswordResetEmail(options: {
  firstName: string | null
  resetUrl: string
  expiresInMinutes: number
}): { subject: string; html: string } {
  const greeting = options.firstName ? `Bonjour ${options.firstName},` : 'Bonjour,'
  const html = emailLayout(`
<h2>Réinitialisation de votre mot de passe</h2>
<p>${escapeHtml(greeting)}</p>
<p>Une réinitialisation a été demandée pour votre espace candidat KoraHire. Cliquez sur le bouton ci-dessous :</p>
<p>
  <a href="${escapeHtml(options.resetUrl)}" style="display:inline-block;padding:12px 20px;background:#0f172a;color:#fff;border-radius:6px;text-decoration:none;margin:8px 0;">
    Choisir un nouveau mot de passe
  </a>
</p>
<p style="color:#64748b;font-size:13px">
  Ce lien expire dans ${options.expiresInMinutes} minutes et ne peut être utilisé qu'une seule fois.
  Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.
</p>
`)
  return { subject: 'Réinitialisation de votre mot de passe · KoraHire', html }
}

export function applicationStatusEmail(options: {
  status: 'hired' | 'rejected'
  jobTitle: string
}): { subject: string; html: string } {
  const jobTitle = escapeHtml(options.jobTitle)

  if (options.status === 'hired') {
    return {
      subject: safeHeader(`Bonne nouvelle concernant votre candidature : ${options.jobTitle}`),
      html: `<p>Bonjour,</p><p>Nous avons le plaisir de vous informer que votre candidature pour <strong>${jobTitle}</strong> a été retenue. Nous vous contacterons très rapidement pour la suite.</p>`,
    }
  }

  return {
    subject: safeHeader(`Mise à jour de votre candidature : ${options.jobTitle}`),
    html: `<p>Bonjour,</p><p>Après examen de votre dossier, nous sommes au regret de ne pas pouvoir donner une suite favorable à votre candidature pour <strong>${jobTitle}</strong>. Nous vous remercions de votre intérêt et vous souhaitons pleine réussite dans vos recherches.</p>`,
  }
}

export function talentPoolNotificationEmail(options: {
  firstName: string | null
  organizationName: string
  event: 'added' | 'removed'
  retentionMonths: number
}): { subject: string; html: string } {
  const hello = options.firstName ? ` ${escapeHtml(options.firstName)}` : ''

  if (options.event === 'added') {
    return {
      subject: safeHeader(
        `Votre profil a été ajouté à notre vivier de talents : ${options.organizationName}`
      ),
      html: `<p>Bonjour${hello},</p><p>Nous avons ajouté votre profil à notre vivier de talents afin de vous proposer opportunément des postes correspondant à votre profil.</p><p>Nous conservons ces informations pendant ${options.retentionMonths} mois. Vous pouvez à tout moment en demander la suppression en répondant à cet e-mail.</p>`,
    }
  }

  return {
    subject: safeHeader(
      `Votre profil a été retiré de notre vivier de talents : ${options.organizationName}`
    ),
    html: `<p>Bonjour${hello},</p><p>Votre profil a été retiré de notre vivier de talents : il ne sera plus utilisé pour vous contacter à l'avenir.</p>`,
  }
}

/** Invitation d'équipe : le lien porte un jeton chiffré, valable 7 jours. */
export function teamInvitationEmail(options: {
  inviterName: string
  organizationName: string
  invitationUrl: string
  expiresInDays: number
}): { subject: string; html: string } {
  const inviter = escapeHtml(options.inviterName)
  const organization = escapeHtml(options.organizationName)
  const html = `
        <p>Bonjour,</p>
        <p>
          <strong>${inviter}</strong> vous invite à rejoindre l’espace
          recrutement de <strong>${organization}</strong> sur KoraHire.
        </p>
        <p>
          <a href="${escapeHtml(options.invitationUrl)}"
             style="display:inline-block;padding:12px 20px;background:#0f172a;color:#fff;
                    border-radius:6px;text-decoration:none">
            Rejoindre l’organisation
          </a>
        </p>
        <p style="color:#64748b;font-size:13px">
          Ce lien expire dans ${options.expiresInDays} jours. Si vous n'attendiez pas
          cette invitation, ignorez ce message.
        </p>
      `.trim()
  return {
    subject: safeHeader(
      `${options.inviterName} vous invite à rejoindre ${options.organizationName}`
    ),
    html,
  }
}
