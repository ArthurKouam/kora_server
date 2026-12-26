import SendTeamInvitationEmail from '#jobs/send_team_invitation_email'
import Organization from '#models/organization'
import TeamInvitation from '#models/team_invitation'
import PlanService from '#services/plan_service'
import TeamInvitationService from '#services/team_invitation'
import { acceptTeamInvitationValidator, createTeamInvitationValidator } from '#validators/team_invitation'
import AuditLogService from '#services/audit_log_service'
import OrganizationRoleService from '#services/organization_role_service'
import { updateTeamMemberRoleValidator } from '#validators/team_invitation'
import { can } from '#services/authorization'
import {
  encryptTeamInvitationToken,
  maskTeamInvitationEmail,
} from '#services/team_invitation_tokens'
import UserTransformer from '#transformers/user_transformer'
import User from '#models/user'
import JobMember from '#models/job_member'
import db from '@adonisjs/lucid/services/db'
import type { HttpContext } from '@adonisjs/core/http'

function hasOnlyKeys(value: unknown, allowed: string[]): boolean {
  if (value === undefined || value === null) return true
  if (typeof value !== 'object' || Array.isArray(value)) return false
  return Object.keys(value).every((key) => allowed.includes(key))
}

function staffInvitationResponse(invitation: TeamInvitation, roleLabel?: string) {
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    roleLabel,
    status: invitation.status,
    deliveryStatus: invitation.deliveryStatus,
    expiresAt: invitation.expiresAt,
    sentAt: invitation.sentAt,
    acceptedAt: invitation.acceptedAt,
    cancelledAt: invitation.cancelledAt,
    createdAt: invitation.createdAt,
    updatedAt: invitation.updatedAt,
  }
}

function publicInvitationResponse(invitation: TeamInvitation, roleLabel?: string) {
  return {
    status: invitation.status,
    email: maskTeamInvitationEmail(invitation.email),
    role: invitation.role,
    roleLabel,
    organization: invitation.organization ? { name: invitation.organization.name } : undefined,
    expiresAt: invitation.expiresAt,
  }
}

export default class TeamInvitationsController {
  private async dispatchEmail(invitation: TeamInvitation, token: string) {
    try {
      await SendTeamInvitationEmail.dispatch({
        invitationId: invitation.id,
        encryptedToken: encryptTeamInvitationToken(token),
        expectedTokenHash: invitation.tokenHash,
      })
        .dedup({ id: `team-invitation:${invitation.id}:${invitation.tokenHash}` })
        .run()
    } catch {
      await TeamInvitation.query()
        .where('id', invitation.id)
        .where('token_hash', invitation.tokenHash)
        .update({ deliveryStatus: 'failed', deliveryError: 'Email could not be queued' })
      invitation.deliveryStatus = 'failed'
      invitation.deliveryError = 'Email could not be queued'
    }
  }

  async index({ auth, response, serialize }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const invitations = await TeamInvitationService.list(user.organizationId)
    const labels = await OrganizationRoleService.labels(
      user.organizationId,
      invitations.map((invitation) => invitation.role)
    )
    return response.ok(
      await serialize(
        invitations.map((invitation) =>
          staffInvitationResponse(invitation, labels.get(invitation.role))
        )
      )
    )
  }

  async show({ auth, params, response, serialize }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const invitation = await TeamInvitationService.findScoped(
      user.organizationId,
      String(params.id)
    )
    if (!invitation) return response.notFound({ error: 'Invitation not found' })
    const label = await OrganizationRoleService.labelForRole(user.organizationId, invitation.role)
    return response.ok(await serialize(staffInvitationResponse(invitation, label)))
  }

  async members({ auth, response, serialize }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const members = await TeamInvitationService.members(user.organizationId)
    const labels = await OrganizationRoleService.labels(
      user.organizationId,
      members.map((member) => member.role)
    )
    const payload = (await serialize(UserTransformer.transform(members))) as {
      data: Array<Record<string, unknown>>
    }
    payload.data = payload.data.map((member) => ({
      ...member,
      roleLabel: labels.get(String(member.role)) ?? member.role,
    }))
    return response.ok(payload)
  }

  async store({ auth, request, response, serialize }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    if (!hasOnlyKeys(request.body(), ['email', 'role'])) {
      return response.unprocessableEntity({ error: 'Unexpected invitation fields' })
    }

    // Quota de membres du plan courant vérifié AVANT toute écriture et tout
    // envoi d'email : inviter quelqu'un puis refuser l'invitation serait absurde
    // côté client, et l'email partirait pour une invitation que personne ne peut
    // accepter.
    const organization = await Organization.find(user.organizationId)
    if (!organization) {
      return response.forbidden({ error: 'Organization not found' })
    }

    const quotaError = await PlanService.checkMemberQuota(organization)
    if (quotaError) {
      return response.paymentRequired({ error: quotaError, code: 'member_quota_reached' })
    }

    const payload = await request.validateUsing(createTeamInvitationValidator)
    const role = await OrganizationRoleService.resolveAssignableRole(organization, payload.role)
    if (!role) {
      return response.unprocessableEntity({
        error: 'Rôle invalide pour votre forfait.',
        errors: [{ field: 'role', message: 'Rôle invalide pour votre forfait.' }],
      })
    }

    const result = await TeamInvitationService.create(user, payload.email, role)

    if (!result.ok) {
      if (result.reason === 'already_member') {
        return response.conflict({ error: 'This user already belongs to the organization' })
      }
      if (result.reason === 'other_organization') {
        return response.conflict({ error: 'This user already belongs to another organization' })
      }
      return response.conflict({ error: 'A pending invitation already exists for this email' })
    }

    await this.dispatchEmail(result.invitation, result.token)
    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'team.invitation.created',
      resourceType: 'invitation',
      resourceId: result.invitation.id,
      description: `Invitation envoyée à ${result.invitation.email}`,
      metadata: { email: result.invitation.email, role: result.invitation.role },
      request,
    })
    const createdLabel = await OrganizationRoleService.labelForRole(
      user.organizationId,
      result.invitation.role
    )
    return response.created(
      await serialize(staffInvitationResponse(result.invitation, createdLabel))
    )
  }

  async resend({ auth, params, request, response, serialize }: HttpContext) {
    if (!hasOnlyKeys(request.body(), [])) {
      return response.unprocessableEntity({ error: 'Unexpected invitation fields' })
    }

    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const result = await TeamInvitationService.resend(user.organizationId, String(params.id))
    if (!result.ok) {
      if (result.reason === 'not_found') {
        return response.notFound({ error: 'Invitation not found' })
      }
      if (result.reason === 'expired') {
        return response.gone({ error: 'Invitation has expired' })
      }
      return response.conflict({ error: 'Only pending invitations can be resent' })
    }

    await this.dispatchEmail(result.invitation, result.token)
    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'team.invitation.resent',
      resourceType: 'invitation',
      resourceId: result.invitation.id,
      description: `Invitation relancée pour ${result.invitation.email}`,
      metadata: { email: result.invitation.email, role: result.invitation.role },
      request,
    })
    const resentLabel = await OrganizationRoleService.labelForRole(
      user.organizationId,
      result.invitation.role
    )
    return response.ok(await serialize(staffInvitationResponse(result.invitation, resentLabel)))
  }

  async cancel({ auth, params, request, response, serialize }: HttpContext) {
    if (!hasOnlyKeys(request.body(), [])) {
      return response.unprocessableEntity({ error: 'Unexpected invitation fields' })
    }

    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const result = await TeamInvitationService.cancel(user.organizationId, String(params.id))
    if (!result.ok) {
      if (result.reason === 'not_found') {
        return response.notFound({ error: 'Invitation not found' })
      }
      if (result.reason === 'accepted') {
        return response.conflict({ error: 'Accepted invitations cannot be cancelled' })
      }
      return response.conflict({ error: 'Only pending invitations can be cancelled' })
    }

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'team.invitation.cancelled',
      resourceType: 'invitation',
      resourceId: result.invitation.id,
      description: `Invitation annulée pour ${result.invitation.email}`,
      metadata: { email: result.invitation.email, role: result.invitation.role },
      request,
    })
    const cancelledLabel = await OrganizationRoleService.labelForRole(
      user.organizationId,
      result.invitation.role
    )
    return response.ok(
      await serialize(staffInvitationResponse(result.invitation, cancelledLabel))
    )
  }

  async updateMemberRole({ auth, params, request, response, serialize }: HttpContext) {
    if (!hasOnlyKeys(request.body(), ['role'])) {
      return response.unprocessableEntity({ error: 'Unexpected member fields' })
    }

    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(params.id))) {
      return response.notFound({ error: 'Member not found' })
    }

    const organization = await Organization.find(user.organizationId)
    if (!organization) return response.forbidden({ error: 'Organization not found' })

    const member = await TeamInvitationService.members(user.organizationId).then((members) =>
      members.find((candidate) => candidate.id === String(params.id))
    )
    if (!member) return response.notFound({ error: 'Member not found' })
    if (member.id === user.id) {
      return response.unprocessableEntity({ error: 'Vous ne pouvez pas modifier votre propre rôle.' })
    }
    if (!(await can(user, 'team.invite'))) {
      return response.forbidden({ error: 'Insufficient permissions' })
    }

    const isAdmin = user.role === 'admin'
    if (isAdmin && member.role === 'owner') {
      return response.forbidden({
        error: 'Un administrateur ne peut pas modifier le rôle d’un propriétaire.',
      })
    }

    const payload = await request.validateUsing(updateTeamMemberRoleValidator)
    const requestedRole = payload.role.trim()
    if (isAdmin && requestedRole === 'owner') {
      return response.forbidden({ error: 'Un administrateur ne peut pas attribuer le rôle de propriétaire.' })
    }

    // Le rôle de propriétaire ne s'attribue que par un propriétaire.
    let nextRole: string | null
    if (requestedRole === 'owner') {
      if (user.role !== 'owner') {
        return response.forbidden({ error: 'Seul un propriétaire peut attribuer ce rôle.' })
      }
      nextRole = 'owner'
    } else {
      nextRole = await OrganizationRoleService.resolveAssignableRole(organization, payload.role)
    }
    if (!nextRole) {
      return response.unprocessableEntity({
        error: 'Rôle invalide pour votre forfait.',
        errors: [{ field: 'role', message: 'Rôle invalide pour votre forfait.' }],
      })
    }

    if (member.role === 'owner' && nextRole !== 'owner') {
      const ownerCount = await User.query()
        .where('organization_id', user.organizationId)
        .where('role', 'owner')
        .count('* as total')
        .first()
      if (Number((ownerCount as { total?: string | number } | null)?.total ?? 0) <= 1) {
        return response.unprocessableEntity({
          error: 'Le dernier propriétaire de l’organisation ne peut pas être rétrogradé.',
          code: 'last_owner',
        })
      }
    }

    const previousRole = member.role
    member.role = nextRole
    await member.save()

    const labels = await OrganizationRoleService.labels(user.organizationId, [previousRole, nextRole])
    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'team.member.role_updated',
      resourceType: 'member',
      resourceId: member.id,
      description: `Rôle de ${member.email} modifié : ${labels.get(previousRole) ?? previousRole} → ${labels.get(nextRole) ?? nextRole}`,
      metadata: { email: member.email, previousRole, role: nextRole },
      request,
    })

    const result = (await serialize(UserTransformer.transform(member))) as {
      data: Record<string, unknown>
    }
    result.data = { ...result.data, roleLabel: labels.get(nextRole) ?? nextRole }
    return response.ok(result)
  }

  async removeMember({ auth, params, request, response }: HttpContext) {
    if (!hasOnlyKeys(request.body(), [])) {
      return response.unprocessableEntity({ error: 'Unexpected member fields' })
    }
    const user = auth.use('web').getUserOrFail()
    if (!user.organizationId) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(params.id))) {
      return response.notFound({ error: 'Member not found' })
    }
    if (!(await can(user, 'team.invite'))) {
      return response.forbidden({ error: 'Insufficient permissions' })
    }
    const member = await User.query()
      .where('id', String(params.id))
      .where('organization_id', user.organizationId)
      .first()
    if (!member) return response.notFound({ error: 'Member not found' })
    if (member.id === user.id) {
      return response.unprocessableEntity({ error: 'Vous ne pouvez pas retirer votre propre compte.' })
    }
    if (user.role === 'admin' && member.role === 'owner') {
      return response.forbidden({
        error: 'Un administrateur ne peut pas retirer un propriétaire.',
      })
    }
    if (member.role === 'owner') {
      const ownerCount = await User.query()
        .where('organization_id', user.organizationId)
        .where('role', 'owner')
        .count('* as total')
        .first()
      if (Number((ownerCount as { total?: string | number } | null)?.total ?? 0) <= 1) {
        return response.unprocessableEntity({
          error: 'Le dernier propriétaire de l’organisation ne peut pas être retiré.',
          code: 'last_owner',
        })
      }
    }

    const previousRole = member.role
    await db.transaction(async (trx) => {
      await JobMember.query({ client: trx })
        .where('organization_id', user.organizationId!)
        .where('user_id', member.id)
        .delete()
      await User.query({ client: trx })
        .where('id', member.id)
        .update({ organization_id: null, role: 'member' })
    })
    member.organizationId = null
    member.role = 'member'

    await AuditLogService.record({
      organizationId: user.organizationId,
      actor: user,
      action: 'team.member.removed',
      resourceType: 'member',
      resourceId: member.id,
      description: `Membre ${member.email} retiré de l’organisation (${previousRole})`,
      metadata: { email: member.email, previousRole },
      request,
    })
    return response.ok({ id: member.id, removed: true })
  }

  async publicShow({ params, response, serialize }: HttpContext) {
    response.header('Cache-Control', 'no-store')
    response.header('Referrer-Policy', 'no-referrer')
    const invitation = await TeamInvitationService.findPublic(String(params.token))
    if (!invitation) return response.notFound({ error: 'Invitation not found' })

    if (invitation.status === 'cancelled' || invitation.status === 'expired') {
      return response.gone({
        status: invitation.status,
        error: 'Invitation is no longer available',
      })
    }
    if (invitation.status === 'accepted') {
      return response.ok(await serialize({ status: 'accepted', acceptedAt: invitation.acceptedAt }))
    }

    const label = await OrganizationRoleService.labelForRole(invitation.organizationId, invitation.role)
    return response.ok(await serialize(publicInvitationResponse(invitation, label)))
  }

  async publicAccept({ auth, params, request, response, serialize }: HttpContext) {
    response.header('Cache-Control', 'no-store')
    response.header('Referrer-Policy', 'no-referrer')
    if (
      !hasOnlyKeys(request.body(), ['firstName', 'lastName', 'password', 'passwordConfirmation'])
    ) {
      return response.unprocessableEntity({ error: 'Unexpected invitation fields' })
    }

    const payload = await request.validateUsing(acceptTeamInvitationValidator)
    const sessionGuard = auth.use('web')
    const sessionUser = (await auth.checkUsing(['web'])) ? sessionGuard.getUserOrFail() : null
    const result = await TeamInvitationService.accept(String(params.token), payload, sessionUser)

    if (!result.ok) {
      switch (result.reason) {
        case 'not_found':
          return response.notFound({ error: 'Invitation not found' })
        case 'gone':
          return response.gone({ error: 'Invitation is no longer available' })
        case 'unauthorized':
          return response.unauthorized({
            error: 'Sign in with the invited email to accept this invitation',
          })
        case 'forbidden':
          return response.forbidden({
            error: 'The current session does not match the invited email',
          })
        case 'other_organization':
          return response.conflict({
            error: 'This account already belongs to another organization',
          })
        case 'invalid_state':
          return response.conflict({ error: 'This invitation can no longer be accepted' })
        case 'registration_required':
          return response.unprocessableEntity({
            errors: [
              { field: 'firstName', message: 'First name is required' },
              { field: 'lastName', message: 'Last name is required' },
              { field: 'password', message: 'Password is required' },
              { field: 'passwordConfirmation', message: 'Password confirmation is required' },
            ],
          })
      }
    }

    await auth.use('web').login(result.user, true)
    if (!result.idempotent) {
      await AuditLogService.record({
        organizationId: result.invitation.organizationId,
        actor: result.user,
        action: 'team.invitation.accepted',
        resourceType: 'invitation',
        resourceId: result.invitation.id,
        description: `Invitation acceptée par ${result.user.email}`,
        metadata: { email: result.user.email, role: result.user.role },
        request,
      })
    }
    return response.ok(await serialize({ status: 'accepted', role: result.user.role }))
  }
}
