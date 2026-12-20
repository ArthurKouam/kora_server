import AuditLog from '#models/audit_log'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'

export interface AuditActor {
  id?: string | null
  firstName?: string | null
  lastName?: string | null
  email?: string | null
}

export interface AuditRequest {
  ip?: () => string | null
  header?: (name: string) => string | undefined
}

export interface AuditRecordInput {
  organizationId: string
  actor?: AuditActor | null
  action: string
  resourceType?: string | null
  resourceId?: string | null
  description?: string | null
  metadata?: Record<string, unknown> | null
  request?: AuditRequest | null
}

function parseMetadata(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

export default class AuditLogService {
  static async record(input: AuditRecordInput): Promise<AuditLog | null> {
    const actorName = input.actor
      ? `${input.actor.firstName ?? ''} ${input.actor.lastName ?? ''}`.trim() || input.actor.email || null
      : null
    const userAgent = input.request?.header?.('user-agent') ?? null

    try {
      return await AuditLog.create({
        organizationId: input.organizationId,
        actorUserId: input.actor?.id ?? null,
        actorName,
        actorEmail: input.actor?.email ?? null,
        action: input.action,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        description: input.description ?? null,
        metadata: JSON.stringify(parseMetadata(input.metadata)),
        ipAddress: input.request?.ip?.() ?? null,
        userAgent: userAgent ? userAgent.slice(0, 255) : null,
        createdAt: DateTime.now(),
      })
    } catch (error) {
      // Une panne du journal ne doit pas annuler l'action métier déjà réussie.
      logger.error({ err: error, action: input.action }, 'Journalisation d’audit impossible')
      return null
    }
  }

  static serialize(log: AuditLog) {
    return {
      id: log.id,
      action: log.action,
      actorName: log.actorName,
      actorEmail: log.actorEmail,
      actorUserId: log.actorUserId,
      resourceType: log.resourceType,
      resourceId: log.resourceId,
      description: log.description,
      metadata: parseMetadata(log.metadata),
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      createdAt: log.createdAt?.toISO() ?? null,
    }
  }
}
