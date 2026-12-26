import OrganizationRole from '#models/organization_role'
import db from '@adonisjs/lucid/services/db'

/**
 * ─────────────────────────────────────────────────────────────────────
 * RBAC - Source de vérité unique des permissions.
 *
 * - Les rôles d'organisation prédéfinis vivent dans `ROLE_PERMISSIONS`.
 * - Les rôles personnalisés d'organisation (forfait Pro+) vivent dans
 *   `organization_roles` (scope `organization`) et sont référencés par
 *   `custom:<uuid>` dans `users.role`.
 * - Les rôles de poste prédéfinis sont stockés par organisation dans
 *   `organization_roles` (scope `job`) et attribués via `job_members`.
 * - Les permissions effectives sur un poste sont l'union du rôle
 *   d'organisation et du rôle de poste : un rôle de poste ajoute des droits,
 *   il n'en retire jamais.
 * ─────────────────────────────────────────────────────────────────────
 */

export const USER_ROLES = ['owner', 'admin', 'recruiter', 'member'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const JOB_ROLES = ['manager', 'evaluator'] as const
export type JobRole = (typeof JOB_ROLES)[number]

export const BUILT_IN_ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Propriétaire',
  admin: 'Administrateur',
  recruiter: 'Recruteur',
  member: 'Membre',
}

export const JOB_ROLE_LABELS: Record<JobRole, string> = {
  manager: 'Responsable',
  evaluator: 'Évaluateur',
}

export const JOB_ROLE_DESCRIPTIONS: Record<JobRole, string> = {
  manager: 'Responsable du recrutement sur ce poste',
  evaluator: 'Évalue les candidatures et entretiens de ce poste',
}

export const JOB_ROLE_DEFINITIONS: Record<JobRole, { name: string; description: string }> = {
  manager: { name: JOB_ROLE_LABELS.manager, description: JOB_ROLE_DESCRIPTIONS.manager },
  evaluator: { name: JOB_ROLE_LABELS.evaluator, description: JOB_ROLE_DESCRIPTIONS.evaluator },
}

export const PERMISSIONS = [
  // Jobs
  'jobs.read',
  'jobs.create',
  'jobs.update',
  'jobs.publish',
  'jobs.delete',

  // Formulaires de candidature dynamiques
  'forms.update',
  'forms.publish',

  // Candidatures
  'applications.read',
  'applications.pipeline',
  'applications.request_information',
  'applications.evaluate',
  'applications.note',
  'applications.view_salary',

  // Candidats
  'candidates.read',
  'candidates.manage',

  // Vivier de talents
  'talent_pool.read',
  'talent_pool.manage',

  // Entretiens
  'interviews.schedule',
  'interviews.update',
  'interviews.feedback',

  // Organisation
  'settings.org',

  // Facturation (paiements, checkout, export global)
  'billing.manage',

  // Équipe
  'team.invite',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export interface PermissionDefinition {
  key: Permission
  label: string
  category: string
}

export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  { key: 'jobs.read', label: 'Consulter les postes', category: 'Postes et formulaires' },
  { key: 'jobs.create', label: 'Créer des postes', category: 'Postes et formulaires' },
  { key: 'jobs.update', label: 'Modifier des postes', category: 'Postes et formulaires' },
  { key: 'jobs.publish', label: 'Publier des postes', category: 'Postes et formulaires' },
  { key: 'jobs.delete', label: 'Supprimer des postes', category: 'Postes et formulaires' },
  {
    key: 'forms.update',
    label: 'Modifier les formulaires de candidature',
    category: 'Postes et formulaires',
  },
  {
    key: 'forms.publish',
    label: 'Publier les formulaires',
    category: 'Postes et formulaires',
  },
  {
    key: 'applications.read',
    label: 'Consulter les candidatures',
    category: 'Candidatures',
  },
  {
    key: 'applications.pipeline',
    label: 'Déplacer dans le pipeline',
    category: 'Candidatures',
  },
  {
    key: 'applications.request_information',
    label: 'Demander des informations au candidat',
    category: 'Candidatures',
  },
  {
    key: 'applications.evaluate',
    label: 'Évaluer les dossiers',
    category: 'Candidatures',
  },
  {
    key: 'applications.note',
    label: 'Ajouter des notes internes',
    category: 'Candidatures',
  },
  {
    key: 'applications.view_salary',
    label: 'Consulter les prétentions salariales',
    category: 'Candidatures',
  },
  { key: 'candidates.read', label: 'Consulter les candidats', category: 'Candidats et vivier' },
  { key: 'candidates.manage', label: 'Gérer les candidats', category: 'Candidats et vivier' },
  {
    key: 'talent_pool.read',
    label: 'Consulter le vivier de talents',
    category: 'Candidats et vivier',
  },
  {
    key: 'talent_pool.manage',
    label: 'Gérer le vivier de talents',
    category: 'Candidats et vivier',
  },
  {
    key: 'interviews.schedule',
    label: 'Planifier les entretiens',
    category: 'Entretiens',
  },
  {
    key: 'interviews.update',
    label: 'Modifier les entretiens',
    category: 'Entretiens',
  },
  {
    key: 'interviews.feedback',
    label: 'Saisir un feedback d’entretien',
    category: 'Entretiens',
  },
  {
    key: 'settings.org',
    label: 'Gérer les paramètres, rôles et audit',
    category: 'Organisation',
  },
  {
    key: 'billing.manage',
    label: 'Gérer la facturation et les exports',
    category: 'Organisation',
  },
  {
    key: 'team.invite',
    label: 'Inviter et gérer les membres',
    category: 'Organisation',
  },
]

export const CUSTOM_ROLE_PREFIX = 'custom:'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VALID_PERMISSIONS = new Set<string>(PERMISSIONS)

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_PATTERN.test(value))
}

/** Permissions d'un rôle de poste prédéfini. */
export const JOB_ROLE_PERMISSIONS: Record<JobRole, readonly Permission[]> = {
  manager: [
    'jobs.read',
    'jobs.update',
    'forms.update',
    'applications.read',
    'applications.pipeline',
    'applications.request_information',
    'applications.evaluate',
    'applications.note',
    'applications.view_salary',
    'candidates.read',
    'talent_pool.read',
    'talent_pool.manage',
    'interviews.schedule',
    'interviews.update',
    'interviews.feedback',
  ],
  evaluator: [
    'jobs.read',
    'applications.read',
    'candidates.read',
    'talent_pool.read',
    'interviews.feedback',
  ],
}

/** Matrice rôle d'organisation → permissions accordées. */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  owner: [...PERMISSIONS],
  admin: [...PERMISSIONS],
  recruiter: PERMISSIONS.filter(
    (permission) =>
      permission !== 'settings.org' &&
      permission !== 'billing.manage' &&
      permission !== 'team.invite'
  ),
  member: ['jobs.create'],
}

export function isBuiltInRole(role: string | null | undefined): role is UserRole {
  return Boolean(role && Object.hasOwn(ROLE_PERMISSIONS, role))
}

export function isBuiltInJobRole(role: string | null | undefined): role is JobRole {
  return Boolean(role && Object.hasOwn(JOB_ROLE_PERMISSIONS, role))
}

export function customRoleId(role: string | null | undefined): string | null {
  if (!role || !role.startsWith(CUSTOM_ROLE_PREFIX)) return null
  const id = role.slice(CUSTOM_ROLE_PREFIX.length)
  return UUID_PATTERN.test(id) ? id : null
}

export function customRoleKey(id: string): string {
  return `${CUSTOM_ROLE_PREFIX}${id}`
}

export function normalizePermissionList(value: unknown): Permission[] {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  return Array.from(new Set(parsed.filter((item): item is Permission => VALID_PERMISSIONS.has(item))))
}

function uniquePermissions(permissions: Permission[]): Permission[] {
  const set = new Set(permissions)
  return PERMISSIONS.filter((permission) => set.has(permission))
}

export interface RoleSubject {
  id?: string | null
  role?: string | null
  organizationId?: string | null
}

function subjectParts(subject: string | RoleSubject | null | undefined, organizationId?: string | null) {
  if (typeof subject === 'string') {
    return { id: null as string | null, role: subject, organizationId: organizationId ?? null }
  }
  return {
    id: subject?.id ?? null,
    role: subject?.role ?? null,
    organizationId: subject?.organizationId ?? organizationId ?? null,
  }
}

async function loadCustomRolePermissions(
  id: string,
  organizationId?: string | null
): Promise<Permission[]> {
  const query = OrganizationRole.query()
    .where('organization_roles.id', id)
    .where('organization_roles.scope', 'organization')
    .join('organizations', 'organizations.id', 'organization_roles.organization_id')
    .join('plans', 'plans.id', 'organizations.plan_id')
    .whereRaw("plans.features->'permissions'->>'defined' = 'true'")
    .select('organization_roles.permissions')

  if (organizationId) {
    query.where('organization_roles.organization_id', organizationId)
  }

  const role = await query.first()
  return role ? normalizePermissionList(role.permissions) : []
}

/** Permissions du rôle d'organisation (prédéfini ou personnalisé). */
export async function effectivePermissions(
  subject: string | RoleSubject | null | undefined,
  organizationId?: string | null
): Promise<Permission[]> {
  const { role, organizationId: orgId } = subjectParts(subject, organizationId)
  if (!role) return []

  if (isBuiltInRole(role)) return [...ROLE_PERMISSIONS[role]]

  const id = customRoleId(role)
  if (!id) return []
  return loadCustomRolePermissions(id, orgId)
}

/** Vérifie qu'un rôle d'organisation détient une permission. */
export async function can(
  subject: string | RoleSubject | null | undefined,
  permission: Permission,
  organizationId?: string | null
): Promise<boolean> {
  const permissions = await effectivePermissions(subject, organizationId)
  return permissions.includes(permission)
}

async function loadJobRolePermissions(
  userId: string | null,
  organizationId: string | null,
  jobId: string
): Promise<Permission[]> {
  if (!userId || !organizationId || !isUuid(userId) || !isUuid(jobId)) return []

  const rows = await db
    .from('job_members as jm')
    .join('jobs as j', 'j.id', 'jm.job_id')
    .join('organization_roles as r', 'r.id', 'jm.role_id')
    .where('jm.job_id', jobId)
    .where('jm.user_id', userId)
    .where('jm.organization_id', organizationId)
    .where('j.organization_id', organizationId)
    .where('r.organization_id', organizationId)
    .where('r.scope', 'job')
    .select('r.permissions')

  return rows.flatMap((row) => normalizePermissionList(row.permissions))
}

async function loadAllJobRolePermissions(
  userId: string | null,
  organizationId: string | null
): Promise<Permission[]> {
  if (!userId || !organizationId || !isUuid(userId)) return []

  const rows = await db
    .from('job_members as jm')
    .join('jobs as j', 'j.id', 'jm.job_id')
    .join('organization_roles as r', 'r.id', 'jm.role_id')
    .where('jm.user_id', userId)
    .where('jm.organization_id', organizationId)
    .where('j.organization_id', organizationId)
    .where('r.organization_id', organizationId)
    .where('r.scope', 'job')
    .select('r.permissions')

  return rows.flatMap((row) => normalizePermissionList(row.permissions))
}

/**
 * Permissions effectives sur un poste : rôle d'organisation + rôle de poste.
 * Retourne une liste vide si le poste n'appartient pas à l'organisation.
 */
export async function effectiveJobPermissions(
  subject: string | RoleSubject | null | undefined,
  jobId: string,
  organizationId?: string | null
): Promise<Permission[]> {
  const { id, role, organizationId: orgId } = subjectParts(subject, organizationId)
  if (!orgId || !isUuid(jobId)) return []

  const job = await db
    .from('jobs')
    .where('id', jobId)
    .where('organization_id', orgId)
    .select('id')
    .first()
  if (!job) return []

  const orgPermissions = await effectivePermissions(role, orgId)
  const jobPermissions = await loadJobRolePermissions(id, orgId, jobId)
  return uniquePermissions([...orgPermissions, ...jobPermissions])
}

/** Union des permissions d'organisation et de tous les rôles de poste de l'utilisateur. */
export async function allEffectivePermissions(
  subject: string | RoleSubject | null | undefined,
  organizationId?: string | null
): Promise<Permission[]> {
  const { id, role, organizationId: orgId } = subjectParts(subject, organizationId)
  const orgPermissions = await effectivePermissions(role, orgId)
  const jobPermissions = await loadAllJobRolePermissions(id, orgId)
  return uniquePermissions([...orgPermissions, ...jobPermissions])
}

/** Vérifie une permission sur un poste précis (union rôle org + rôle poste). */
export async function canOnJob(
  subject: string | RoleSubject | null | undefined,
  jobId: string,
  permission: Permission,
  organizationId?: string | null
): Promise<boolean> {
  const permissions = await effectiveJobPermissions(subject, jobId, organizationId)
  return permissions.includes(permission)
}

/** Vrai si la permission est accordée par le rôle d'organisation ou un rôle de poste. */
export async function hasPermissionAnywhere(
  subject: string | RoleSubject | null | undefined,
  permission: Permission,
  organizationId?: string | null
): Promise<boolean> {
  const { id, role, organizationId: orgId } = subjectParts(subject, organizationId)
  if (await can(role, permission, orgId)) return true
  const jobPermissions = await loadAllJobRolePermissions(id, orgId)
  return jobPermissions.includes(permission)
}

/**
 * Identifiants des postes de l'organisation accessibles pour une permission.
 *
 * - Si le rôle d'organisation accorde la permission : tous les postes de
 *   l'organisation sont accessibles.
 * - Sinon : seuls les postes où un rôle de poste accorde cette permission.
 * - Un Membre sans affectation obtient donc une liste vide.
 */
export async function accessibleJobIds(
  subject: string | RoleSubject | null | undefined,
  permission: Permission = 'jobs.read',
  organizationId?: string | null
): Promise<string[]> {
  const { id, role, organizationId: orgId } = subjectParts(subject, organizationId)
  if (!orgId || !isUuid(orgId)) return []

  if (await can(role, permission, orgId)) {
    const rows = await db
      .from('jobs')
      .where('organization_id', orgId)
      .select('id')
      .orderBy('created_at', 'desc')
    return rows.map((row) => String(row.id))
  }

  if (!id || !isUuid(id)) return []

  const rows = await db
    .from('jobs as j')
    .join('job_members as jm', 'jm.job_id', 'j.id')
    .join('organization_roles as r', 'r.id', 'jm.role_id')
    .where('j.organization_id', orgId)
    .where('jm.organization_id', orgId)
    .where('jm.user_id', id)
    .where('r.organization_id', orgId)
    .where('r.scope', 'job')
    .select('j.id as job_id', 'r.permissions')

  const allowed = new Set<string>()
  for (const row of rows) {
    if (normalizePermissionList(row.permissions).includes(permission)) {
      allowed.add(String(row.job_id))
    }
  }
  return Array.from(allowed)
}

/** Union des postes accessibles pour au moins l'une des permissions. */
export async function accessibleJobIdsForAny(
  subject: string | RoleSubject | null | undefined,
  permissions: readonly Permission[],
  organizationId?: string | null
): Promise<string[]> {
  const { id, role, organizationId: orgId } = subjectParts(subject, organizationId)
  if (!orgId || !isUuid(orgId)) return []

  const orgPermissions = await effectivePermissions(role, orgId)
  if (permissions.some((permission) => orgPermissions.includes(permission))) {
    const rows = await db
      .from('jobs')
      .where('organization_id', orgId)
      .select('id')
      .orderBy('created_at', 'desc')
    return rows.map((row) => String(row.id))
  }

  if (!id || !isUuid(id)) return []

  const rows = await db
    .from('jobs as j')
    .join('job_members as jm', 'jm.job_id', 'j.id')
    .join('organization_roles as r', 'r.id', 'jm.role_id')
    .where('j.organization_id', orgId)
    .where('jm.organization_id', orgId)
    .where('jm.user_id', id)
    .where('r.organization_id', orgId)
    .where('r.scope', 'job')
    .select('j.id as job_id', 'r.permissions')

  const allowed = new Set<string>()
  for (const row of rows) {
    const granted = normalizePermissionList(row.permissions)
    if (permissions.some((permission) => granted.includes(permission))) {
      allowed.add(String(row.job_id))
    }
  }
  return Array.from(allowed)
}

/** Rôle de poste (ligne organization_roles) de l'utilisateur sur un poste donné. */
export async function jobRoleFor(
  subject: string | RoleSubject | null | undefined,
  jobId: string,
  organizationId?: string | null
): Promise<{ id: string; systemKey: string | null; permissions: Permission[] } | null> {
  const { id, organizationId: orgId } = subjectParts(subject, organizationId)
  if (!id || !orgId || !isUuid(id) || !isUuid(jobId)) return null

  const row = await db
    .from('job_members as jm')
    .join('jobs as j', 'j.id', 'jm.job_id')
    .join('organization_roles as r', 'r.id', 'jm.role_id')
    .where('jm.job_id', jobId)
    .where('jm.user_id', id)
    .where('jm.organization_id', orgId)
    .where('j.organization_id', orgId)
    .where('r.organization_id', orgId)
    .where('r.scope', 'job')
    .select('r.id', 'r.system_key', 'r.permissions')
    .first()

  if (!row) return null
  return {
    id: String(row.id),
    systemKey: row.system_key ?? null,
    permissions: normalizePermissionList(row.permissions),
  }
}
