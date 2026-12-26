import Job from '#models/job'
import Organization from '#models/organization'
import env from '#start/env'

/**
 * Organisation ciblée par les career pages (slug public). Les colonnes
 * exposées au public sont volontairement limitées.
 */
export async function resolveCareerOrganization(orgSlug: string): Promise<Organization | null> {
  return Organization.query()
    .where('slug', orgSlug)
    .select(
      'id',
      'name',
      'slug',
      'logo_url',
      'about',
      'description',
      'website',
      'email',
      'industry',
      'city',
      'country'
    )
    .first()
}

/**
 * Offre publiée d'une organisation donnée. Null si elle n'existe pas, n'est pas
 * publiée, ou appartient à une autre organisation - volontairement indistinguable
 * pour ne pas révéler l'existence d'une offre d'un autre tenant.
 */
export async function resolvePublishedCareerJob(
  orgId: string,
  jobSlug: string
): Promise<Job | null> {
  return Job.query()
    .where('organization_id', orgId)
    .where('slug', jobSlug)
    .andWhere('status', 'published')
    .first()
}

/**
 * Page de confirmation : le lien doit survivre à un partage d'écran et à un
 * retour en arrière, donc le chemin est construit depuis les slugs publics de
 * l'organisation et de l'offre, jamais depuis un identifiant interne.
 *
 * Le chemin suit `/careers/{org}/{jobSlug}/confirm` côté frontend.
 */
export function careerApplicationConfirmationUrl(
  organization: Organization,
  job: Job,
  token: string
): string {
  const frontendUrl = env.get('FRONTEND_URL').replace(/\/$/, '')
  const org = encodeURIComponent(organization.slug)
  const jobSlug = encodeURIComponent(job.slug)
  return `${frontendUrl}/careers/${org}/${jobSlug}/confirm?token=${encodeURIComponent(token)}`
}
