import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Rôles d'organisation et rôles de poste.
 *
 * - `organization_roles.scope` distingue les rôles d'organisation (rôles
 *   personnalisés historiques) des rôles limités à un poste.
 * - `job_members` porte l'unique rôle de poste d'un membre sur un poste.
 * - Les anciens rôles `hiring_manager` et `interviewer` deviennent `member`
 *   avec, lorsque c'est possible, une affectation de poste équivalente.
 */
const MANAGER_PERMISSIONS = [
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
]

const EVALUATOR_PERMISSIONS = [
  'jobs.read',
  'applications.read',
  'candidates.read',
  'talent_pool.read',
  'interviews.feedback',
]

const JOB_ROLE_DEFINITIONS = [
  {
    key: 'manager',
    name: 'Responsable',
    description: 'Responsable du recrutement sur ce poste',
    permissions: MANAGER_PERMISSIONS,
  },
  {
    key: 'evaluator',
    name: 'Évaluateur',
    description: 'Évalue les candidatures et entretiens de ce poste',
    permissions: EVALUATOR_PERMISSIONS,
  },
] as const

export default class extends BaseSchema {
  protected tableName = 'organization_roles'

  /** Requête SQL exécutée dans l'ordre des opérations de schéma. */
  private sql(query: string, bindings?: unknown[]) {
    this.defer(async (db) => {
      await db.rawQuery(query, bindings as never)
    })
  }

  async up() {
    this.schema.alterTable('organization_roles', (table) => {
      table.string('scope', 20).notNullable().defaultTo('organization')
      table.string('system_key', 40).nullable()
      table.unique(['organization_id', 'scope', 'system_key'], 'organization_roles_scope_key_unique')
      table.unique(['id', 'organization_id'], 'organization_roles_id_organization_unique')
    })

    this.sql(`
      ALTER TABLE organization_roles
      ADD CONSTRAINT organization_roles_scope_check CHECK (scope IN ('organization', 'job'))
    `)

    // Un rôle de poste peut porter le même nom qu'un rôle d'organisation :
    // l'unicité du nom s'applique désormais par scope.
    this.sql(
      'ALTER TABLE organization_roles DROP CONSTRAINT IF EXISTS organization_roles_organization_id_name_unique'
    )
    this.sql(`
      ALTER TABLE organization_roles
      ADD CONSTRAINT organization_roles_org_scope_name_unique UNIQUE (organization_id, scope, name)
    `)

    this.sql(`
      ALTER TABLE jobs
      ADD CONSTRAINT jobs_id_organization_unique UNIQUE (id, organization_id)
    `)
    this.sql(`
      ALTER TABLE users
      ADD CONSTRAINT users_id_organization_unique UNIQUE (id, organization_id)
    `)

    this.schema.createTable('job_members', (table) => {
      table.uuid('id').primary().notNullable().defaultTo(this.raw('gen_random_uuid()'))
      table.uuid('organization_id').notNullable()
      table.uuid('job_id').notNullable()
      table.uuid('user_id').notNullable()
      table.uuid('role_id').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').nullable()

      table.unique(['job_id', 'user_id'], 'job_members_job_user_unique')
      table.index(['organization_id'])
      table.index(['user_id'])
      table.index(['role_id'])
    })

    this.sql(`
      ALTER TABLE job_members
      ADD CONSTRAINT job_members_organization_foreign
      FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
    `)
    this.sql(`
      ALTER TABLE job_members
      ADD CONSTRAINT job_members_job_organization_foreign
      FOREIGN KEY (job_id, organization_id) REFERENCES jobs(id, organization_id) ON DELETE CASCADE
    `)
    this.sql(`
      ALTER TABLE job_members
      ADD CONSTRAINT job_members_user_organization_foreign
      FOREIGN KEY (user_id, organization_id) REFERENCES users(id, organization_id) ON DELETE CASCADE
    `)
    this.sql(`
      ALTER TABLE job_members
      ADD CONSTRAINT job_members_role_organization_foreign
      FOREIGN KEY (role_id, organization_id)
      REFERENCES organization_roles(id, organization_id) ON DELETE RESTRICT
    `)

    for (const role of JOB_ROLE_DEFINITIONS) {
      this.sql(
        `
        INSERT INTO organization_roles
          (organization_id, name, description, permissions, scope, system_key, created_at, updated_at)
        SELECT o.id, ?, ?, ?::jsonb, 'job', ?, NOW(), NOW()
        FROM organizations o
        WHERE NOT EXISTS (
          SELECT 1 FROM organization_roles r
          WHERE r.organization_id = o.id AND r.scope = 'job' AND r.system_key = ?
        )
        `,
        [role.name, role.description, JSON.stringify(role.permissions), role.key, role.key]
      )
    }

    // Les anciens responsables couvraient tous les postes de leur organisation.
    this.sql(`
      INSERT INTO job_members (organization_id, job_id, user_id, role_id, created_at, updated_at)
      SELECT u.organization_id, j.id, u.id, r.id, NOW(), NOW()
      FROM users u
      JOIN jobs j ON j.organization_id = u.organization_id
      JOIN organization_roles r
        ON r.organization_id = u.organization_id
       AND r.scope = 'job'
       AND r.system_key = 'manager'
      WHERE u.role = 'hiring_manager' AND u.organization_id IS NOT NULL
      ON CONFLICT (job_id, user_id) DO NOTHING
    `)

    // Les anciens intervieweurs devenaient évaluateurs des postes dont ils
    // suivaient déjà les entretiens assignés.
    this.sql(`
      INSERT INTO job_members (organization_id, job_id, user_id, role_id, created_at, updated_at)
      SELECT DISTINCT u.organization_id, j.id, u.id, r.id, NOW(), NOW()
      FROM users u
      JOIN interviews i ON i.assigned_to = u.id
      JOIN applications a ON a.id = i.application_id
      JOIN jobs j ON j.id = a.job_id AND j.organization_id = u.organization_id
      JOIN organization_roles r
        ON r.organization_id = u.organization_id
       AND r.scope = 'job'
       AND r.system_key = 'evaluator'
      WHERE u.role = 'interviewer' AND u.organization_id IS NOT NULL
      ON CONFLICT (job_id, user_id) DO NOTHING
    `)

    // Les nouvelles contraintes doivent exister avant de convertir les rôles.
    this.sql('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check')
    this.sql(
      'ALTER TABLE team_invitations DROP CONSTRAINT IF EXISTS team_invitations_role_check'
    )

    this.sql(`
      UPDATE users SET role = 'member' WHERE role IN ('hiring_manager', 'interviewer')
    `)
    this.sql(`
      UPDATE team_invitations
         SET role = 'member'
       WHERE role IN ('hiring_manager', 'interviewer')
    `)

    this.sql(`
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
        role IN ('owner', 'admin', 'recruiter', 'member')
        OR role ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    `)
    this.sql(`
      ALTER TABLE team_invitations ADD CONSTRAINT team_invitations_role_check CHECK (
        role IN ('admin', 'recruiter', 'member')
        OR role ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    `)
  }

  async down() {
    this.sql('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check')
    this.sql('ALTER TABLE team_invitations DROP CONSTRAINT IF EXISTS team_invitations_role_check')

    this.sql(`UPDATE users SET role = 'recruiter' WHERE role = 'member'`)
    this.sql(`UPDATE team_invitations SET role = 'recruiter' WHERE role = 'member'`)

    this.sql(`
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
        role IN ('owner', 'admin', 'recruiter', 'hiring_manager', 'interviewer')
        OR role ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    `)
    this.sql(`
      ALTER TABLE team_invitations ADD CONSTRAINT team_invitations_role_check CHECK (
        role IN ('admin', 'recruiter', 'hiring_manager', 'interviewer')
        OR role ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    `)

    this.schema.dropTableIfExists('job_members')

    this.sql('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_id_organization_unique')
    this.sql('ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_id_organization_unique')
    this.sql(
      'ALTER TABLE organization_roles DROP CONSTRAINT IF EXISTS organization_roles_id_organization_unique'
    )
    this.sql(
      'ALTER TABLE organization_roles DROP CONSTRAINT IF EXISTS organization_roles_scope_key_unique'
    )
    this.sql(
      'ALTER TABLE organization_roles DROP CONSTRAINT IF EXISTS organization_roles_scope_check'
    )
    this.sql(
      'ALTER TABLE organization_roles DROP CONSTRAINT IF EXISTS organization_roles_org_scope_name_unique'
    )
    this.sql(`DELETE FROM organization_roles WHERE scope = 'job'`)

    this.schema.alterTable('organization_roles', (table) => {
      table.dropColumn('scope')
      table.dropColumn('system_key')
    })

    this.sql(`
      ALTER TABLE organization_roles
      ADD CONSTRAINT organization_roles_organization_id_name_unique UNIQUE (organization_id, name)
    `)
  }
}
