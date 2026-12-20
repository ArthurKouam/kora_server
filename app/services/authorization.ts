import OrganizationRole from '#models/organization_role'

/**
 * ─────────────────────────────────────────────────────────────────────
 * RBAC — Source de vérité unique des permissions par rôle.
 *
 * - Les rôles prédéfinis vivent dans `ROLE_PERMISSIONS`.
 * - Les rôles personnalisés (forfait Pro+) vivent dans `organization_roles`
 *   et sont référencés par `custom:<uuid>` dans `users.role`.
 * - Le middleware `permission` applique le RBAC global sur les routes.
 * - Les Bouncers (`app/policies/*`) ajoutent les règles contextuelles sur
 *   les ressources (ex : un interviewer ne modifie que les entretiens qui
 *   lui sont assignés).
 * ─────────────────────────────────────────────────────────────────────
 */

export const USER_ROLES = ['owner', 'admin', 'recruiter', 'hiring_manager', 'interviewer'] as const

export type UserRole = (typeof USER_ROLES)[number]

export const BUILT_IN_ROLE_LABELS: Record<UserRole, string> = {
  owner: 'Propriétaire',
  admin: 'Administrateur',
  recruiter: 'Recruteur',
  hiring_manager: 'Responsable recrutement',
  interviewer: 'Intervieweur',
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

const READ_ONLY: readonly Permission[] = [
  'jobs.read',
  'applications.read',
  'candidates.read',
  'talent_pool.read',
]

const PIPELINE: readonly Permission[] = [
  ...READ_ONLY,
  'applications.pipeline',
  'applications.evaluate',
  'applications.note',
  'talent_pool.manage',
  'interviews.schedule',
  'interviews.update',
  'interviews.feedback',
]

/** Matrice rôle → permissions accordées */
export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  owner: [...PERMISSIONS],
  admin: PERMISSIONS.filter(
    (permission) =>
      permission !== 'team.invite' && permission !== 'applications.request_information'
  ),
  recruiter: [
    ...PIPELINE,
    'candidates.manage',
    'applications.request_information',
    'jobs.create',
    'jobs.update',
    'jobs.publish',
    'jobs.delete',
    'forms.update',
    'forms.publish',
  ],
  hiring_manager: [...PIPELINE],
  interviewer: [...READ_ONLY, 'interviews.feedback'],
}

export function isBuiltInRole(role: string | null | undefined): role is UserRole {
  return Boolean(role && Object.hasOwn(ROLE_PERMISSIONS, role))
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

export interface RoleSubject {
  role?: string | null
  organizationId?: string | null
}

function subjectParts(subject: string | RoleSubject | null | undefined, organizationId?: string | null) {
  if (typeof subject === 'string') {
    return { role: subject, organizationId: organizationId ?? null }
  }
  return {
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

/** Permissions effectives du rôle (prédéfini ou personnalisé). */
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

/** Vérifie qu'un rôle (prédéfini ou personnalisé) détient une permission. */
export async function can(
  subject: string | RoleSubject | null | undefined,
  permission: Permission,
  organizationId?: string | null
): Promise<boolean> {
  const { role, organizationId: orgId } = subjectParts(subject, organizationId)
  if (!role) return false

  if (isBuiltInRole(role)) return ROLE_PERMISSIONS[role].includes(permission)

  const id = customRoleId(role)
  if (!id) return false
  const permissions = await loadCustomRolePermissions(id, orgId)
  return permissions.includes(permission)
}
