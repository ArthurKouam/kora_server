import Application from '#models/application'
import Job from '#models/job'
import { reportQueryValidator } from '#validators/report'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import AccessScope from '#services/access_scope'

export default class ReportsController {
  /**
   * GET /dashboard/reports?days=7|30|90
   * Agrégations de l'organisation sur la période choisie :
   * - volume quotidien des candidatures
   * - répartition par source et par statut (entonnoir)
   * - détail par poste (volume, recrutements, conversion)
   */
  async index({ auth, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organizationId = user.organizationId
    if (!organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const payload = await request.validateUsing(reportQueryValidator)
    const days = payload.days ?? 30
    const today = DateTime.now().startOf('day')
    const since = today.minus({ days: days - 1 })

    const accessibleJobIds = await AccessScope.jobIds(user, 'applications.read')
    if (accessibleJobIds.length === 0) {
      const perDay = Array.from({ length: days }, (_, index) => ({
        date: since.plus({ days: index }).toISODate()!,
        count: 0,
      }))
      return response.ok({
        period: { days, from: since.toISODate(), to: today.toISODate() },
        perDay,
        perSource: [],
        statusCounts: [],
        perJob: [],
        totals: {
          totalApplications: 0,
          activeJobs: 0,
          hiredCount: 0,
          conversionRate: 0,
        },
      })
    }
    const applications = await Application.query()
      .join('jobs', 'jobs.id', 'applications.job_id')
      .where('jobs.organization_id', organizationId)
      .whereIn('applications.job_id', accessibleJobIds)
      .where('applications.applied_at', '>=', since.toSQL()!)
      .select(
        'applications.status',
        'applications.source',
        'applications.applied_at',
        'applications.job_id'
      )

    const perDayMap = new Map<string, number>()
    for (let i = 0; i < days; i++) {
      perDayMap.set(since.plus({ days: i }).toISODate()!, 0)
    }

    const sourceMap = new Map<string, number>()
    const statusMap = new Map<string, number>()
    const jobMap = new Map<string, { applications: number; hired: number }>()

    for (const application of applications) {
      const day = application.appliedAt.toISODate()
      if (day && perDayMap.has(day)) perDayMap.set(day, (perDayMap.get(day) ?? 0) + 1)

      const source = application.source ?? 'other'
      sourceMap.set(source, (sourceMap.get(source) ?? 0) + 1)
      statusMap.set(application.status, (statusMap.get(application.status) ?? 0) + 1)

      const jobCounts = jobMap.get(application.jobId) ?? { applications: 0, hired: 0 }
      jobCounts.applications += 1
      if (application.status === 'hired') jobCounts.hired += 1
      jobMap.set(application.jobId, jobCounts)
    }

    const [jobs, activeJobs] = await Promise.all([
      jobMap.size
        ? Job.query()
            .where('organization_id', organizationId)
            .whereIn('id', Array.from(jobMap.keys()))
            .select('id', 'title', 'status')
        : Promise.resolve([]),
      Job.query()
        .where('organization_id', organizationId)
        .whereIn('id', accessibleJobIds)
        .whereIn('status', ['published', 'paused'])
        .select('id'),
    ])

    const jobsById = new Map(jobs.map((job) => [job.id, job]))
    const perJob = Array.from(jobMap.entries())
      .map(([jobId, counts]) => {
        const job = jobsById.get(jobId)
        return {
          jobId,
          title: job?.title ?? 'Poste supprimé',
          status: job?.status ?? 'archived',
          applications: counts.applications,
          hired: counts.hired,
          conversionRate: Math.round((counts.hired / counts.applications) * 1000) / 10,
        }
      })
      .sort((a, b) => b.applications - a.applications)

    const totalApplications = applications.length
    const hiredCount = statusMap.get('hired') ?? 0

    return response.ok({
      period: { days, from: since.toISODate(), to: today.toISODate() },
      perDay: Array.from(perDayMap.entries()).map(([date, count]) => ({ date, count })),
      perSource: Array.from(sourceMap.entries())
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count),
      statusCounts: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
      perJob,
      totals: {
        totalApplications,
        activeJobs: activeJobs.length,
        hiredCount,
        conversionRate:
          totalApplications > 0 ? Math.round((hiredCount / totalApplications) * 1000) / 10 : 0,
      },
    })
  }
}
