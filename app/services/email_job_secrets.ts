import encryption from '@adonisjs/core/services/encryption'

const PURPOSE = 'email-job-secret'

/** Chiffre un secret (lien à usage unique, code OTP…) avant de le mettre en file. */
export function encryptEmailSecret(value: string): string {
  return encryption.encrypt(value, { purpose: PURPOSE })
}

export function decryptEmailSecret(value: string): string {
  const decrypted = encryption.decrypt<string>(value, PURPOSE)
  if (!decrypted) {
    throw new Error('Invalid encrypted email job secret')
  }
  return decrypted
}
