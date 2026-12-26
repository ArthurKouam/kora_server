import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import Job from '#models/job'
import JobFormVersion from '#models/job_form_version'
import JobStatusHistory from '#models/job_status_history'
import Organization from '#models/organization'
import User from '#models/user'
import JobMember from '#models/job_member'
import AuditLogService from '#services/audit_log_service'
import PlanService from '#services/plan_service'
import AccessScope from '#services/access_scope'
import JobMemberService from '#services/job_member_service'
import JobSkillService from '#services/job_skill_service'
import { isUuid } from '#services/authorization'
import { createJobValidator, updateJobValidator } from '#validators/job'
import { DateTime } from 'luxon'

/** Statuts comptés dans le pipeline affiché sur la liste des postes. */
const PIPELINE_STATUSES = [
  'new',
  'shortlisted',
  'interview',
  'offer',
  'hired',
  'rejected',
  'withdrawn',
] as const

/** Les colonnes `decimal` sont typées string par le générateur Lucid */
function normalizeJobPayload<
  T extends { salaryMin?: number | string | null; salaryMax?: number | string | null },
>(
  payload: T
): Omit<T, 'salaryMin' | 'salaryMax'> & { salaryMin: string | null; salaryMax: string | null } {
  return {
    ...payload,
    salaryMin:
      payload.salaryMin !== null && payload.salaryMin !== undefined
        ? String(payload.salaryMin)
        : null,
    salaryMax:
      payload.salaryMax !== null && payload.salaryMax !== undefined
        ? String(payload.salaryMax)
        : null,
  }
}

export default class JobsController {
  private serializeJob(job: Job, canViewSalary: boolean) {
    const data = job.serialize() as Record<string, unknown>
    if (!canViewSalary) {
      delete data.salaryMin
      delete data.salaryMax
      delete data.salaryCurrency
    }
    return data
  }
  /**
   * Publie le brouillon de formulaire d'un poste qui vient d'être publié.
   *
   * La page carrière n'expose que `activeFormVersion`, renseigné uniquement par
   * la publication explicite d'une version. Un formulaire laissé en brouillon
   * resterait donc invisible des candidats, y compris lorsque le poste est
   * publié dans la foulée de sa création.
   *
   * On ne touche pas à un poste qui a déjà une version active : publier le
   * poste ne doit pas remplacer une version déjà en ligne.
   */
  private async publishDraftFormIfNeeded(job: Job): Promise<void> {
    if (job.status !== 'published') return
    if (job.activeFormVersionId) return

    const draft = await JobFormVersion.query()
      .where('job_id', job.id)
      .whereNull('published_at')
      .first()

    if (!draft) return

    draft.publishedAt = DateTime.now()
    await draft.save()

    job.activeFormVersionId = draft.id
    await job.save()
  }

  /**
   * GET /jobs
   * Retourne la liste des jobs de l'organisation de l'utilisateur
   */
  async index({ auth, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const { page = 1, limit = 20, status, search } = request.qs()
    const accessibleIds = await AccessScope.jobIds(user, 'jobs.read')

    const query = Job.query()
      .where('organization_id', user.organizationId)
      .whereIn('id', accessibleIds)
      .orderBy('created_at', 'desc')
    if (accessibleIds.length === 0) query.whereRaw('1 = 0')

    if (status) {
      await query.where('status', status)
    }

    if (search) {
      await query.whereILike('title', `%${search}%`)
    }

    const jobs = await query.paginate(page, limit)
    const jobIds = jobs.all().map((job) => job.id)

    // Une seule agrégation pour toute la page, plutôt qu'une requête par poste.
    const rows = jobIds.length
      ? await db
          .from('applications')
          .select('job_id', 'status')
          .count('* as total')
          .whereIn('job_id', jobIds)
          .groupBy('job_id', 'status')
      : []

    const countsByJob = new Map<string, Record<string, number>>()
    for (const row of rows as Array<{ job_id: string; status: string; total: string | number }>) {
      const counts = countsByJob.get(row.job_id) ?? {}
      counts[row.status] = Number(row.total)
      countsByJob.set(row.job_id, counts)
    }

    const data = await Promise.all(
      jobs.all().map(async (job) => {
        const stored = countsByJob.get(job.id) ?? {}
        const byStatus = Object.fromEntries(
          PIPELINE_STATUSES.map((status) => [status, stored[status] ?? 0])
        ) as Record<string, number>

        return {
          ...this.serializeJob(
            job,
            await AccessScope.canOnJob(user, job.id, 'applications.view_salary')
          ),
          pipeline: {
            total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
            byStatus,
          },
        }
      })
    )

    return response.ok({ data, meta: jobs.getMeta() })
  }

  /**
   * POST /jobs
   * Crée un nouveau job
   */
  async store({ auth, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const payload = await request.validateUsing(createJobValidator)

    // Quota d'offres actives du plan courant, avant toute écriture.
    const organization = await Organization.find(user.organizationId)
    if (!organization) {
      return response.forbidden({ error: 'Organization not found' })
    }

    const quotaError = await PlanService.checkJobQuota(organization)
    if (quotaError) {
      return response.paymentRequired({ error: quotaError, code: 'job_quota_reached' })
    }

    const canPublish = await AccessScope.hasOrgPermission(user, 'jobs.publish')
    const isOrganizationManager = await JobMemberService.isOrganizationManager(user)
    const { team, skills, ...jobPayload } = payload
    const isPublished = canPublish && payload.status === 'published'
    const status = isPublished ? 'published' : 'draft'

    // Équipe initiale : réservée aux gestionnaires d'organisation ; pour les
    // autres, le créateur devient responsable du poste.
    let managerId = user.id
    let managerDescription: string | null = null
    const evaluatorEntries: Array<{ userId: string; description: string | null }> = []

    if (isOrganizationManager && team && team.length > 0) {
      const userIds = team.map((entry) => entry.userId)
      if (new Set(userIds).size !== userIds.length) {
        return response.unprocessableEntity({
          error: "Un membre de l'équipe ne peut être assigné qu'une seule fois.",
        })
      }
      if (team.filter((entry) => entry.role === 'manager').length > 1) {
        return response.unprocessableEntity({
          error: 'Un poste ne peut avoir qu’un seul responsable.',
        })
      }
      const organizationUsers = await User.query()
        .where('organization_id', user.organizationId)
        .whereIn('id', userIds)
      if (organizationUsers.length !== userIds.length) {
        return response.unprocessableEntity({
          error: "Un membre de l'équipe n'appartient pas à l'organisation.",
        })
      }

      const managerEntry = team.find((entry) => entry.role === 'manager')
      if (managerEntry) {
        managerId = managerEntry.userId
        managerDescription = managerEntry.description ?? null
      }

      const seenEvaluators = new Set<string>()
      for (const entry of team) {
        if (entry.role !== 'evaluator' || entry.userId === managerId) continue
        if (seenEvaluators.has(entry.userId)) continue
        seenEvaluators.add(entry.userId)
        evaluatorEntries.push({
          userId: entry.userId,
          description: entry.description ?? null,
        })
      }
    }

    const job = await db.transaction(async (trx) => {
      const created = await Job.create(
        {
          ...normalizeJobPayload(jobPayload),
          organizationId: user.organizationId!,
          createdBy: user.id,
          status,
          publishedAt: isPublished ? DateTime.now() : null,
        },
        { client: trx }
      )

      const jobRoles = await JobMemberService.ensureJobRoles(user.organizationId!, trx)
      const managerRole = jobRoles.get('manager')!
      const evaluatorRole = jobRoles.get('evaluator')!

      await JobMember.create(
        {
          organizationId: user.organizationId!,
          jobId: created.id,
          userId: managerId,
          roleId: managerRole.id,
          description: managerDescription,
        },
        { client: trx }
      )

      for (const evaluator of evaluatorEntries) {
        await JobMember.create(
          {
            organizationId: user.organizationId!,
            jobId: created.id,
            userId: evaluator.userId,
            roleId: evaluatorRole.id,
            description: evaluator.description,
          },
          { client: trx }
        )
      }

      return created
    })

    if (Array.isArray(skills)) {
      await JobSkillService.sync(job.id, skills)
    }

    await this.publishDraftFormIfNeeded(job)

    await job.load('organization')
    await job.load('user')
    await job.load('skills', (skillsQuery) => skillsQuery.preload('skill'))

    await AuditLogService.record({
      organizationId: organization.id,
      actor: user,
      action: 'job.created',
      resourceType: 'job',
      resourceId: job.id,
      description: `Poste « ${job.title} » créé`,
      metadata: { title: job.title, status: job.status },
      request,
    })

    return response.created(job)
  }

  /**
   * GET /jobs/:id
   * Retourne un job spécifique
   */
  async show({ auth, params, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const job = await AccessScope.scopedJob(user, String(params.id), 'jobs.read')
    if (!job) return response.notFound({ error: 'Job not found' })

    await job.load('organization')
    await job.load('user')
    await job.load('skills', (skillsQuery) => skillsQuery.preload('skill'))
    if (await AccessScope.canOnJob(user, job.id, 'applications.read')) {
      await job.load('applications', (applicationsQuery) =>
        applicationsQuery.preload('candidate').orderBy('applied_at', 'desc')
      )
    }

    return response.ok(
      this.serializeJob(
        job,
        await AccessScope.canOnJob(user, job.id, 'applications.view_salary')
      )
    )
  }

  /**
   * PUT /jobs/:id
   * Met à jour un job
   */
  async update({ auth, params, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const job = await AccessScope.scopedJob(user, String(params.id), 'jobs.update')
    if (!job) return response.notFound({ error: 'Job not found' })

    const payload = await request.validateUsing(updateJobValidator)

    const previousStatus = job.status
    const willPublish = payload.status === 'published' && !job.publishedAt
    const publishesJob = payload.status === 'published' && previousStatus !== 'published'

    // La publication (y compris republier une offre en pause ou clôturée) exige
    // la permission `jobs.publish` sur ce poste : un Responsable de poste peut
    // modifier l'offre, mais pas la publier.
    if (publishesJob && !(await AccessScope.canOnJob(user, job.id, 'jobs.publish'))) {
      return response.forbidden({
        error: 'Permission jobs.publish requise pour publier ce poste.',
      })
    }

    // `status` ne peut jamais être null en base : on ignore une valeur nulle
    const { status, skills, ...rest } = normalizeJobPayload(payload)
    job.merge(rest)
    if (status !== null && status !== undefined) {
      job.status = status as typeof job.status
    }

    // Si on passe en status 'published', mettre published_at à maintenant
    if (willPublish) {
      job.publishedAt = DateTime.now()
    }

    await job.save()

    if (Array.isArray(skills)) {
      await JobSkillService.sync(job.id, skills)
    }

    await this.publishDraftFormIfNeeded(job)

    // Historique de changement de statut (utilisé par le dashboard)
    if (payload.status && payload.status !== previousStatus) {
      await JobStatusHistory.create({
        jobId: job.id,
        fromStatus: previousStatus,
        toStatus: payload.status,
        changedByType: 'user',
        changedByUserId: user.id,
      })
    }

    await job.load('organization')
    await job.load('user')
    await job.load('skills', (skillsQuery) => skillsQuery.preload('skill'))

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'job.updated',
      resourceType: 'job',
      resourceId: job.id,
      description:
        previousStatus !== job.status
          ? `Poste « ${job.title} » : statut ${previousStatus} → ${job.status}`
          : `Poste « ${job.title} » modifié`,
      metadata: {
        title: job.title,
        previousStatus,
        status: job.status,
        fields: Object.keys(payload),
      },
      request,
    })

    return response.ok(
      this.serializeJob(
        job,
        await AccessScope.canOnJob(user, job.id, 'applications.view_salary')
      )
    )
  }

  /**
   * POST /jobs/:id/publish
   * Passe un poste au statut publié. Permission `jobs.publish` requise sur ce
   * poste (rôle d'organisation ou rôle de poste qui la porte).
   */
  async publish({ auth, params, response, request }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const jobId = String(params.id)
    if (!isUuid(jobId)) return response.notFound({ error: 'Job not found' })

    const job = await AccessScope.scopedJob(user, jobId, 'jobs.publish')
    if (!job) {
      const exists = await Job.query()
        .where('id', jobId)
        .where('organization_id', user.organizationId)
        .first()
      if (exists) {
        return response.forbidden({ error: 'Permission jobs.publish requise pour publier ce poste.' })
      }
      return response.notFound({ error: 'Job not found' })
    }

    const previousStatus = job.status
    job.status = 'published'
    if (!job.publishedAt) job.publishedAt = DateTime.now()
    await job.save()

    await this.publishDraftFormIfNeeded(job)

    if (previousStatus !== 'published') {
      await JobStatusHistory.create({
        jobId: job.id,
        fromStatus: previousStatus,
        toStatus: 'published',
        changedByType: 'user',
        changedByUserId: user.id,
      })
    }

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'job.published',
      resourceType: 'job',
      resourceId: job.id,
      description: `Poste « ${job.title} » publié (statut ${previousStatus} → published)`,
      metadata: { title: job.title, previousStatus, status: job.status },
      request,
    })

    await job.load('organization')
    await job.load('user')
    return response.ok(
      this.serializeJob(
        job,
        await AccessScope.canOnJob(user, job.id, 'applications.view_salary')
      )
    )
  }

  /**
   * DELETE /jobs/:id
   * Supprime un job
   */
  async destroy({ auth, params, response, request }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    await user.load('organization')

    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const job = await AccessScope.scopedJob(user, String(params.id), 'jobs.delete')
    if (!job) return response.notFound({ error: 'Job not found' })

    await job.delete()

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'job.deleted',
      resourceType: 'job',
      resourceId: job.id,
      description: `Poste « ${job.title} » supprimé`,
      metadata: { title: job.title },
      request,
    })

    return response.noContent()
  }
}
