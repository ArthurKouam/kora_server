import { OrganizationSchema } from '#database/schema'
import { belongsTo, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import User from '#models/user'
import Job from '#models/job'
import Tag from '#models/tag'
import EmailTemplate from '#models/email_template'
import Plan from '#models/plan'
import Payment from '#models/payment'
import TeamInvitation from '#models/team_invitation'

import OrganizationRole from '#models/organization_role'

export default class Organization extends OrganizationSchema {
  static selfAssignPrimaryKey = false

  @hasMany(() => OrganizationRole)
  declare roles: HasMany<typeof OrganizationRole>

  @hasMany(() => User)
  declare users: HasMany<typeof User>

  @hasMany(() => Job)
  declare jobs: HasMany<typeof Job>

  @hasMany(() => Tag)
  declare tags: HasMany<typeof Tag>

  @hasMany(() => EmailTemplate)
  declare emailTemplates: HasMany<typeof EmailTemplate>

  @belongsTo(() => Plan)
  declare plan: BelongsTo<typeof Plan>

  @hasMany(() => Payment)
  declare payments: HasMany<typeof Payment>

  @hasMany(() => TeamInvitation)
  declare teamInvitations: HasMany<typeof TeamInvitation>
}
