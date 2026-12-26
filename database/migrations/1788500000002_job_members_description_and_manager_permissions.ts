import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Complète les rôles de poste introduits dans la migration précédente :
 * - le Responsable de poste peut modifier l'offre et son formulaire, mais
 *   jamais la publier (`jobs.publish` reste réservé aux rôles d'organisation
 *   qui le détiennent déjà) ;
 * - `job_members.description` permet de préciser brièvement le rôle confié à
 *   un membre de l'équipe du poste.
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

const PREVIOUS_MANAGER_PERMISSIONS = [
  'jobs.read',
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

export default class extends BaseSchema {
  protected tableName = 'job_members'

  async up() {
    this.schema.alterTable('job_members', (table) => {
      table.text('description').nullable()
    })

    this.defer(async (db) => {
      await db.rawQuery(
        `UPDATE organization_roles
            SET permissions = ?::jsonb
          WHERE scope = 'job' AND system_key = 'manager'`,
        [JSON.stringify(MANAGER_PERMISSIONS)]
      )
    })
  }

  async down() {
    this.defer(async (db) => {
      await db.rawQuery(
        `UPDATE organization_roles
            SET permissions = ?::jsonb
          WHERE scope = 'job' AND system_key = 'manager'`,
        [JSON.stringify(PREVIOUS_MANAGER_PERMISSIONS)]
      )
    })

    this.schema.alterTable('job_members', (table) => {
      table.dropColumn('description')
    })
  }
}
