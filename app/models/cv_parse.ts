import { CvParseSchema } from '#database/schema'
import { hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import CandidateDocument from '#models/candidate_document'

/** Statuts du cycle de vie d'une analyse. */
export const CV_PARSE_STATUSES = [
  'pending',
  'processing',
  'completed',
  'failed',
  'unsupported',
] as const

export type CvParseStatus = (typeof CV_PARSE_STATUSES)[number]

export default class CvParse extends CvParseSchema {
  static selfAssignPrimaryKey = false

  @hasMany(() => CandidateDocument)
  declare documents: HasMany<typeof CandidateDocument>
}
