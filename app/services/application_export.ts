import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { buildCsv } from '#services/csv'

/**
 * Borne haute/basse d'une journée, au format attendu par PostgreSQL.
 *
 * `toSQL()` est typé `string | null` par Luxon, alors que le validateur impose
 * déjà un format ISO court : la DateTime est donc toujours valide et la valeur
 * de repli n'est jamais atteinte.
 */
export function sqlDayBoundary(isoDate: string, edge: 'startOf' | 'endOf'): string {
  const date = DateTime.fromISO(isoDate)
  const bounded = edge === 'startOf' ? date.startOf('day') : date.endOf('day')
  return bounded.toSQL() ?? bounded.toISO() ?? isoDate
}

export interface ApplicationExportFilters {
  jobId?: string
  status?: string
  from?: string
  to?: string
}

/**
 * Exporte les candidatures accessibles de l'organisation au format CSV.
 * Le filtrage par postes accessibles est appliqué en amont (`AccessScope`).
 */
export async function buildApplicationsExport(options: {
  organizationId: string
  accessibleJobIds: string[]
  filters: ApplicationExportFilters
}): Promise<{ csv: string; filename: string }> {
  const { filters } = options
  const query = db
    .query()
    .from('applications')
    .join('jobs', 'jobs.id', 'applications.job_id')
    .join('candidates', 'candidates.id', 'applications.candidate_id')
    .where('jobs.organization_id', options.organizationId)
    .whereIn('applications.job_id', options.accessibleJobIds)
    .select(
      'applications.id',
      'applications.status',
      'applications.applied_at',
      'applications.source',
      'jobs.title as job_title',
      'candidates.first_name',
      'candidates.last_name',
      'candidates.email',
      'candidates.phone'
    )

  if (filters.jobId) {
    query.where('applications.job_id', filters.jobId)
  }
  if (filters.status) {
    query.where('applications.status', filters.status)
  }
  if (filters.from) {
    query.where('applications.applied_at', '>=', sqlDayBoundary(filters.from, 'startOf'))
  }
  if (filters.to) {
    query.where('applications.applied_at', '<=', sqlDayBoundary(filters.to, 'endOf'))
  }

  const rows = await query.orderBy('applications.applied_at', 'desc')

  const headers = [
    'Candidature',
    'Poste',
    'Nom',
    'Prénom',
    'Email',
    'Téléphone',
    'Statut',
    'Source',
    'Date de candidature',
  ]

  const csv = buildCsv(
    headers,
    rows.map((row: any) => [
      row.id,
      row.job_title,
      row.last_name,
      row.first_name,
      row.email,
      row.phone,
      row.status,
      row.source,
      DateTime.fromSQL(row.applied_at).toFormat('yyyy-LL-dd HH:mm'),
    ])
  )

  const filename = `korahire-candidatures-${DateTime.now().toFormat('yyyyLLdd-HHmm')}.csv`

  return { csv, filename }
}
