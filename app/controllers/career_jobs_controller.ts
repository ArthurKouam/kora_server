import Job from '#models/job'
import { resolveCareerOrganization } from '#services/career_service'
import {
  careerIndexValidator,
  EMPLOYMENT_TYPES,
  parseCsvFilter,
  WORKPLACE_TYPES,
} from '#validators/career'
import type { HttpContext } from '@adonisjs/core/http'

/**
 * Offres publiques des career pages (aucune authentification).
 * N'expose que les offres publiées et la version PUBLIÉE du formulaire.
 *
 * Les routes d'offres sont scopingées par organisation : `jobs` n'a qu'une
 * unicité (organization_id, slug), donc un slug seul n'identifie pas une offre
 * de façon univoque à l'échelle de la plateforme.
 */
export default class CareerJobsController {
  /**
   * GET /career/orgs/:orgSlug/jobs
   * Liste paginée des offres publiées d'une organisation, avec filtres.
   */
  async index({ params, request, response }: HttpContext) {
    const organization = await resolveCareerOrganization(String(params.orgSlug))
    if (!organization) {
      return response.notFound({ error: 'Organization not found' })
    }

    const {
      page = 1,
      limit = 20,
      search,
      employmentType,
      workplaceType,
      city,
      country,
    } = await request.validateUsing(careerIndexValidator)

    const query = Job.query()
      .where('organization_id', organization.id)
      .andWhere('status', 'published')
      .orderBy('published_at', 'desc')

    if (search) {
      await query.where((builder) => {
        builder.whereILike('title', `%${search}%`).orWhereILike('description', `%${search}%`)
      })
    }
    const employmentTypes = parseCsvFilter(employmentType, EMPLOYMENT_TYPES)
    if (employmentTypes) {
      await query.whereIn('employment_type', employmentTypes)
    }

    const workplaceTypes = parseCsvFilter(workplaceType, WORKPLACE_TYPES)
    if (workplaceTypes) {
      await query.whereIn('workplace_type', workplaceTypes)
    }
    if (city) {
      await query.whereILike('city', `%${city}%`)
    }
    if (country) {
      await query.whereILike('country', `%${country}%`)
    }

    const jobs = await query.paginate(page, limit)

    return response.ok({
      organization: {
        name: organization.name,
        slug: organization.slug,
        logoUrl: organization.logoUrl,
        about: organization.about,
        description: organization.description,
        website: organization.website,
        /** Destinataire de la candidature spontanée proposée en pied de liste. */
        email: organization.email,
        industry: organization.industry,
        city: organization.city,
        country: organization.country,
      },
      data: jobs.all().map((job) => ({
        id: job.id,
        title: job.title,
        slug: job.slug,
        employmentType: job.employmentType,
        workplaceType: job.workplaceType,
        experienceLevel: job.experienceLevel,
        location: job.location,
        city: job.city,
        country: job.country,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        salaryCurrency: job.salaryCurrency,
        publishedAt: job.publishedAt,
        closingDate: job.closingDate,
      })),
      meta: jobs.getMeta(),
    })
  }

  /**
   * GET /career/orgs/:orgSlug/jobs/:jobSlug
   * Détail d'une offre publiée + version publiée de son formulaire.
   */
  async show({ params, response }: HttpContext) {
    const organization = await resolveCareerOrganization(String(params.orgSlug))
    if (!organization) {
      return response.notFound({ error: 'Organization not found' })
    }

    const job = await Job.query()
      .where('organization_id', organization.id)
      .where('slug', String(params.jobSlug))
      .andWhere('status', 'published')
      .first()

    if (!job) {
      return response.notFound({ error: 'Job not found' })
    }

    let form: { id: string; definition: unknown } | null = null
    if (job.activeFormVersionId) {
      const version = await job.related('activeFormVersion').query().first()
      // Défense en profondeur : un pointeur vers un brouillon ne serait jamais exposé
      if (version && version.publishedAt !== null) {
        form = { id: version.id, definition: version.definition }
      }
    }

    return response.ok({
      job: {
        id: job.id,
        title: job.title,
        slug: job.slug,
        description: job.description,
        employmentType: job.employmentType,
        workplaceType: job.workplaceType,
        experienceLevel: job.experienceLevel,
        location: job.location,
        city: job.city,
        country: job.country,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        salaryCurrency: job.salaryCurrency,
        closingDate: job.closingDate,
        publishedAt: job.publishedAt,
        organization: {
          name: organization.name,
          logoUrl: organization.logoUrl,
          about: organization.about,
        },
      },
      form,
    })
  }
}
