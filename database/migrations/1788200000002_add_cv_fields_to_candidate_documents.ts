import { BaseSchema } from '@adonisjs/lucid/schema'

/** Hash du fichier et analyse liée à un CV. */
export default class extends BaseSchema {
  protected tableName = 'candidate_documents'

  async up() {
    this.schema.table(this.tableName, (table) => {
      table.string('content_hash', 64).nullable()
      table.uuid('cv_parse_id').nullable()
      table.index(['content_hash'])
      table.foreign('cv_parse_id').references('id').inTable('cv_parses').onDelete('SET NULL')
    })
  }

  async down() {
    this.schema.table(this.tableName, (table) => {
      table.dropColumn('content_hash')
      table.dropColumn('cv_parse_id')
    })
  }
}
