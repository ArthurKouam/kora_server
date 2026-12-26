import { JobMemberSchema } from '#database/schema'
import Organization from '#models/organization'
import OrganizationRole from '#models/organization_role'
import Job from '#models/job'
import User from '#models/user'
import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'

export default class JobMember extends JobMemberSchema {
  static selfAssignPrimaryKey = false

  @belongsTo(() => Organization)
  declare organization: BelongsTo<typeof Organization>

  @belongsTo(() => Job)
  declare job: BelongsTo<typeof Job>

  @belongsTo(() => User)
  declare user: BelongsTo<typeof User>

  @belongsTo(() => OrganizationRole, { foreignKey: 'roleId' })
  declare role: BelongsTo<typeof OrganizationRole>
}
