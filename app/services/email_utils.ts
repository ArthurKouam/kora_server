/**
 * Helpers partagés pour les emails HTML et texte brut.
 *
 * Les noms de candidats, d'organisations ou d'offres sont saisis par des
 * utilisateurs : ils ne doivent jamais être injectés tels quels dans le HTML
 * ou les en-têtes d'un email.
 */

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' })[character]!
  )
}

export function escapeText(value: string): string {
  return [...value]
    .filter((character) => {
      const code = character.charCodeAt(0)
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127)
    })
    .join('')
}

export function safeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}
