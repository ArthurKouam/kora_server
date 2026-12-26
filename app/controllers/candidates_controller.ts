import type { HttpContext } from '@adonisjs/core/http'
import Candidate from '#models/candidate'
import Job from '#models/job'
import TalentPoolEntry from '#models/talent_pool_entry'
import { candidateIndexValidator } from '#validators/candidate'
import AccessScope from '#services/access_scope'

/** Une candidature dans l'un de ces statuts n'est plus « en cours ». */
const TERMINAL_APPLICATION_STATUSES = ['hired', 'rejected', 'withdrawn']

export default class CandidatesController {
  /**
   * GET /candidates
   * Retourne les candidats ayant postulé à au moins une offre de l'organisation.
   *
   * La liste alimente l'annuaire global : recherche, filtre par poste, filtre
   * par localisation et tri par dernière activité. Les options de filtre sont
   * renvoyées avec la pagination pour éviter un second aller-retour côté UI.
   */
  async index({ auth, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    const organizationId = user.organizationId

    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const payload = await request.validateUsing(candidateIndexValidator)
    const page = payload.page ?? 1
    const limit = payload.limit ?? 20
    const sort = payload.sort ?? 'last_activity_desc'
    const search = payload.search ?? null
    const jobId = payload.jobId ?? null

    const accessibleJobIds = await AccessScope.jobIds(user, 'candidates.read')
    const canReadPool = await AccessScope.hasOrgPermission(user, 'talent_pool.read')
    if (accessibleJobIds.length === 0) {
      return response.ok({
        data: [],
        meta: {
          total: 0,
          perPage: limit,
          currentPage: page,
          lastPage: 1,
          filters: { jobs: [], locations: [] },
        },
      })
    }
    if (payload.filter === 'pool' && !canReadPool) {
      return response.forbidden({ error: 'Insufficient permissions' })
    }

    const query = Candidate.query()
      .where('organization_id', organizationId)
      .whereHas('applications', (applicationsQuery) =>
        applicationsQuery.whereIn('job_id', accessibleJobIds)
      )
      .preload('applications', (applicationsQuery) =>
        applicationsQuery
          .whereIn('job_id', accessibleJobIds)
          .preload('job', (jobsQuery) => jobsQuery.select('id', 'title'))
          .orderBy('updated_at', 'desc')
      )

    if (search) {
      query.where((candidatesQuery) => {
        candidatesQuery
          .whereILike('first_name', `%${search}%`)
          .orWhereILike('last_name', `%${search}%`)
          .orWhereILike('email', `%${search}%`)
          .orWhereILike('phone', `%${search}%`)
      })
    }

    // Onglets de l'annuaire. `all` (ou l'absence de filtre) ne restreint rien.
    if (payload.filter === 'active') {
      query.whereHas('applications', (applicationsQuery) =>
        applicationsQuery.whereNotIn('status', TERMINAL_APPLICATION_STATUSES)
      )
    }

    if (payload.filter === 'pool') {
      query.whereHas('talentPoolEntries', (entriesQuery) =>
        entriesQuery.where('organization_id', organizationId).where('status', 'active')
      )
    }

    if (jobId) {
      if (!accessibleJobIds.includes(jobId)) {
        query.whereRaw('1 = 0')
      } else {
        query.whereHas('applications', (applicationsQuery) => {
          applicationsQuery.where('job_id', jobId)
        })
      }
    }

    if (payload.city) {
      query.where('city', payload.city)
    }

    if (payload.country) {
      query.where('country', payload.country)
    }

    if (sort === 'name_asc') {
      query.orderBy('last_name', 'asc').orderBy('first_name', 'asc')
    } else {
      /**
       * La date affichée est celle de la dernière candidature, pas celle du
       * profil candidat : un candidat recontacté récemment doit remonter même
       * si sa fiche n'a pas été modifiée.
       */
      const direction = sort === 'last_activity_asc' ? 'asc' : 'desc'
      const placeholders = accessibleJobIds.map(() => '?').join(', ')
      query.orderByRaw(
        `(
          SELECT MAX(COALESCE(applications.updated_at, applications.applied_at))
          FROM applications
          INNER JOIN jobs ON jobs.id = applications.job_id
          WHERE applications.candidate_id = candidates.id
            AND jobs.organization_id = ?
            AND applications.job_id IN (${placeholders})
        ) ${direction}`,
        [organizationId, ...accessibleJobIds]
      )
    }

    const [candidates, jobs, locations] = await Promise.all([
      query.paginate(page, limit),
      Job.query()
        .where('organization_id', organizationId)
        .whereIn('id', accessibleJobIds)
        .select('id', 'title')
        .orderBy('title', 'asc'),
      Candidate.query()
        .where('organization_id', organizationId)
        .whereHas('applications', (applicationsQuery) =>
          applicationsQuery.whereIn('job_id', accessibleJobIds)
        )
        .where((candidatesQuery) => {
          candidatesQuery.whereNotNull('city').orWhereNotNull('country')
        })
        .select('city', 'country')
        .groupBy('city', 'country')
        .orderBy('country', 'asc')
        .orderBy('city', 'asc'),
    ])

    return response.ok({
      data: candidates.all().map((candidate) => {
        const applications = candidate.applications.map((application) => ({
          id: application.id,
          jobId: application.jobId,
          jobTitle: application.job?.title ?? null,
          status: application.status,
          appliedAt: application.appliedAt,
          updatedAt: application.updatedAt,
        }))
        const latestApplication = candidate.applications[0]

        return {
          id: candidate.id,
          firstName: candidate.firstName,
          lastName: candidate.lastName,
          email: candidate.email,
          avatarUrl: candidate.avatarUrl,
          location: candidate.location,
          city: candidate.city,
          country: candidate.country,
          applicationsCount: applications.length,
          applications,
          lastActivity:
            latestApplication?.updatedAt ??
            latestApplication?.appliedAt ??
            candidate.updatedAt ??
            candidate.createdAt,
        }
      }),
      meta: {
        ...candidates.getMeta(),
        filters: {
          jobs: jobs.map((job) => ({ id: job.id, title: job.title })),
          locations: locations.map((location) => ({
            city: location.city,
            country: location.country,
            label: [location.city, location.country].filter(Boolean).join(', '),
          })),
        },
      },
    })
  }

  /**
   * GET /candidates/:id
   * Retourne les détails d'un candidat avec ses documents, expériences, formations, compétences et candidatures.
   */
  async show({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    const organizationId = user.organizationId

    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const accessibleJobIds = await AccessScope.jobIds(user, 'candidates.read')
    if (accessibleJobIds.length === 0) {
      return response.notFound({ error: 'Candidate not found' })
    }
    const canReadPool = await AccessScope.hasOrgPermission(user, 'talent_pool.read')

    const candidate = await Candidate.query()
      .where('id', params.id)
      .where('organization_id', organizationId)
      .whereHas('applications', (applicationsQuery) =>
        applicationsQuery.whereIn('job_id', accessibleJobIds)
      )
      .preload('documents', (documentsQuery) =>
        documentsQuery
          .where((documentsSubQuery) => {
            documentsSubQuery
              .whereNull('application_id')
              .orWhereHas('application', (applicationQuery) =>
                applicationQuery.whereIn('job_id', accessibleJobIds)
              )
          })
          .preload('cvParse')
          .orderBy('created_at', 'asc')
      )
      .preload('experiences')
      .preload('educations')
      .preload('skills', (skillsQuery) => skillsQuery.preload('skill'))
      .preload('applications', (applicationsQuery) =>
        applicationsQuery
          .whereIn('job_id', accessibleJobIds)
          .preload('job')
          .preload('cvDocument')
          .orderBy('applied_at', 'desc')
      )
      .firstOrFail()

    // Le bouton « Ajouter au vivier » de la fiche candidat est désactivé si le
    // candidat y figure déjà - même contrat que le détail d'une candidature.
    const poolEntry = canReadPool
      ? await TalentPoolEntry.query()
          .where('organization_id', organizationId)
          .where('candidate_id', candidate.id)
          .select('id', 'status')
          .first()
      : null

    const documents = candidate.documents.map((document) => ({
      ...document.serialize(),
      cvParse: document.cvParse
        ? { status: document.cvParse.status, completedAt: document.cvParse.completedAt?.toISO() ?? null }
        : null,
    }))

    return response.ok({
      ...candidate.serialize(),
      documents,
      ...(canReadPool
        ? { talentPool: poolEntry ? { id: poolEntry.id, status: poolEntry.status } : null }
        : {}),
    })
  }
}
