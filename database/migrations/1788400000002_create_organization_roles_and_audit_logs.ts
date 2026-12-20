import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Rôles personnalisés et journal d'audit (P2).
 *
 * `organization_roles` stocke les rôles propres à une organisation, référencés
 * dans `users.role` / `team_invitations.role` par `custom:<uuid>`. Les rôles
 * prédéfinis restent dans le code (`app/services/authorization.ts`).
 *
 * `audit_logs` conserve l'auteur et le contexte d'une action sensible, même si
 * le compte ou la ressource est supprimé ensuite.
 */
export default class extends BaseSchema {
  protected tableName = 'organization_roles'

  async up() {
    this.schema.createTable('organization_roles', (table) => {
      table.uuid('id').primary().notNullable().defaultTo(this.raw('gen_random_uuid()'))
      table
        .uuid('organization_id')
        .notNullable()
        .references('id')
        .inTable('organizations')
        .onDelete('CASCADE')
      table
        .uuid('created_by_user_id')
        .nullable()
        .references('id')
        .inTable('users')
        .onDelete('SET NULL')
      table.string('name', 80).notNullable()
      table.string('description', 255).nullable()
      table.jsonb('permissions').notNullable().defaultTo('[]')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').nullable()

      table.unique(['organization_id', 'name'])
      table.index(['organization_id'])
    })

    this.schema.createTable('audit_logs', (table) => {
      table.uuid('id').primary().notNullable().defaultTo(this.raw('gen_random_uuid()'))
      table
        .uuid('organization_id')
        .notNullable()
        .references('id')
        .inTable('organizations')
        .onDelete('CASCADE')
      table
        .uuid('actor_user_id')
        .nullable()
        .references('id')
        .inTable('users')
        .onDelete('SET NULL')
      table.string('actor_name', 160).nullable()
      table.string('actor_email', 254).nullable()
      table.string('action', 80).notNullable()
      table.string('resource_type', 60).nullable()
      table.string('resource_id', 64).nullable()
      table.text('description').nullable()
      table.jsonb('metadata').nullable().defaultTo('{}')
      table.string('ip_address', 64).nullable()
      table.string('user_agent', 255).nullable()
      table.timestamp('created_at').notNullable()

      table.index(['organization_id', 'created_at'])
      table.index(['organization_id', 'action'])
    })

    await this.raw('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check')
    await this.raw(`
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
        role IN ('owner', 'admin', 'recruiter', 'hiring_manager', 'interviewer')
        OR role ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    `)
    await this.raw(
      'ALTER TABLE team_invitations DROP CONSTRAINT IF EXISTS team_invitations_role_check'
    )
    await this.raw(`
      ALTER TABLE team_invitations ADD CONSTRAINT team_invitations_role_check CHECK (
        role IN ('admin', 'recruiter', 'hiring_manager', 'interviewer')
        OR role ~ '^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
    `)

    await this.raw(
      `UPDATE plans SET features = features - 'permissions' WHERE slug = 'plus'`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(features, '{roles}', '{"label":"Rôles standards","defined":true}'::jsonb)
        WHERE slug = 'plus'`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(features, '{permissions}', '{"label":"Rôles personnalisés","defined":true}'::jsonb)
        WHERE slug IN ('pro', 'enterprise')`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(
            features,
            '{audit}',
            COALESCE(features->'audit', '{}'::jsonb) || '{"label":"Journal d''audit","defined":true}'::jsonb
          )
        WHERE slug IN ('plus', 'pro', 'enterprise')`
    )
  }

  async down() {
    this.schema.dropTable('audit_logs')
    this.schema.dropTable(this.tableName)

    await this.raw(`UPDATE users SET role = 'recruiter' WHERE role LIKE 'custom:%'`)
    await this.raw(`UPDATE team_invitations SET role = 'recruiter' WHERE role LIKE 'custom:%'`)
    await this.raw('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check')
    await this.raw(`
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
        role IN ('owner', 'admin', 'recruiter', 'hiring_manager', 'interviewer')
      )
    `)
    await this.raw(
      'ALTER TABLE team_invitations DROP CONSTRAINT IF EXISTS team_invitations_role_check'
    )
    await this.raw(`
      ALTER TABLE team_invitations ADD CONSTRAINT team_invitations_role_check CHECK (
        role IN ('admin', 'recruiter', 'hiring_manager', 'interviewer')
      )
    `)

    await this.raw(
      `UPDATE plans SET features = features - 'roles' WHERE slug = 'plus'`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(features, '{permissions}', '{"label":"Standard","defined":true}'::jsonb)
        WHERE slug = 'plus'`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(features, '{permissions}', '{"label":"Renforcés si disponibles","defined":false}'::jsonb)
        WHERE slug = 'pro'`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(features, '{permissions}', '{"label":"Renforcés si disponibles","defined":true}'::jsonb)
        WHERE slug = 'enterprise'`
    )
    await this.raw(
      `UPDATE plans
          SET features = jsonb_set(
            features,
            '{audit}',
            COALESCE(features->'audit', '{}'::jsonb) || '{"label":"Permissions et audit","defined":true}'::jsonb
          )
        WHERE slug IN ('plus', 'pro', 'enterprise')`
    )
  }
}
