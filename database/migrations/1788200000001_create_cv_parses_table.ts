import { BaseSchema } from '@adonisjs/lucid/schema'

/** Analyse d'un CV, un résultat par contenu — hash SHA-256 contenu-addressed. */
export default class extends BaseSchema {
  protected tableName = 'cv_parses'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary().notNullable().defaultTo(this.raw('gen_random_uuid()'))
      table.string('document_hash', 64).notNullable().unique()
      table.string('status', 16).notNullable().defaultTo('pending')
      table.jsonb('result').nullable()
      table.string('model', 80).nullable()
      table.integer('prompt_tokens').nullable()
      table.integer('completion_tokens').nullable()
      table.text('error').nullable()
      table.integer('attempts').notNullable().defaultTo(0)
      table.timestamp('started_at').nullable()
      table.timestamp('completed_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').nullable()

      table.index(['status'])
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
