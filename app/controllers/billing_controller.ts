import type { HttpContext } from '@adonisjs/core/http'
import Payment from '#models/payment'
import Plan from '#models/plan'
import AuditLogService from '#services/audit_log_service'
import PlanService from '#services/plan_service'
import { UTF8_BOM } from '#services/csv'
import AccessScope from '#services/access_scope'
import { organizationForUser } from '#services/request_scope'
import { buildApplicationsExport } from '#services/application_export'
import { initiateCheckout } from '#services/billing_checkout'
import { syncPaymentWithProvider } from '#services/payment_service'
import {
  checkoutValidator,
  confirmValidator,
  exportApplicationsValidator,
} from '#validators/billing'

export default class BillingController {
  /**
   * GET /billing/plans
   * Plans publics, pour la page tarifs. `enterprise` est inclus : il n'est pas
   * achetable mais doit être affiché.
   */
  async plans({ response }: HttpContext) {
    const plans = await PlanService.allPlans()

    return response.ok(
      plans.map((plan) => ({
        id: plan.id,
        slug: plan.slug,
        name: plan.name,
        description: plan.description,
        priceXaf: plan.priceXaf,
        priceXafYearly: plan.priceXafYearly,
        durationDays: plan.durationDays,
        maxActiveJobs: plan.maxActiveJobs,
        maxMembers: plan.maxMembers,
        features: plan.features,
        isPublic: plan.isPublic,
        isPurchasable: plan.isPurchasable(),
        contactEmail: plan.contactEmail,
      }))
    )
  }

  /**
   * GET /billing/subscription
   * Plan courant + consommation. Alimente le bandeau et le compteur
   * « 3 / 5 offres actives ».
   */
  async subscription({ auth, response }: HttpContext) {
    const organization = await organizationForUser(auth.use('web').getUserOrFail())
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const usage = await PlanService.usage(organization)

    return response.ok({
      plan: usage.plan
        ? {
            id: usage.plan.id,
            slug: usage.plan.slug,
            name: usage.plan.name,
            durationDays: usage.plan.durationDays,
          }
        : null,
      isActive: usage.isActive,
      expiresAt: usage.expiresAt,
      remainingDays: usage.remainingDays,
      isExpiringSoon: usage.isExpiringSoon,
      usage: {
        activeJobs: usage.activeJobs,
        members: usage.members,
      },
      limits: usage.limits,
      capabilities: usage.capabilities,
    })
  }

  /**
   * GET /billing/payments
   * Historique de facturation.
   */
  async payments({ auth, response }: HttpContext) {
    const organization = await organizationForUser(auth.use('web').getUserOrFail())
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const payments = await Payment.query()
      .where('organization_id', organization.id)
      .preload('plan')
      .orderBy('created_at', 'desc')
      .limit(50)

    return response.ok(
      payments.map((payment) => ({
        id: payment.id,
        reference: payment.notchpayReference,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        planName: payment.plan?.name ?? null,
        durationDays: payment.durationDays,
        paidAt: payment.paidAt?.toISO() ?? null,
        createdAt: payment.createdAt.toISO(),
      }))
    )
  }

  /**
   * POST /billing/checkout
   * Crée la transaction chez NotchPay et renvoie l'URL de paiement hébergé.
   *
   * Le montant vient du plan en base, jamais du payload.
   */
  async checkout({ auth, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organization = await organizationForUser(user)
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const payload = await request.validateUsing(checkoutValidator)

    const result = await initiateCheckout({
      organization,
      user,
      planId: payload.planId,
      period: payload.period,
      phone: payload.phone,
    })

    if (result.kind === 'plan_not_found') {
      return response.notFound({ error: 'Plan not found' })
    }

    if (result.kind === 'forbidden') {
      return response.forbidden({
        error: result.error,
        contactEmail: result.contactEmail,
      })
    }

    if (result.kind === 'usage_conflict') {
      const conflict = result.conflict
      return response.conflict({
        error: conflict.message,
        code: 'PLAN_LIMIT_EXCEEDED',
        usage: conflict.usage,
        limits: conflict.limits,
        exceeded: conflict.exceeded,
      })
    }

    if (result.kind === 'provider_error') {
      if (result.code) {
        return response.status(result.status).send({ error: result.error, code: result.code })
      }
      return response.status(result.status).send({ error: result.error })
    }

    const payment = result.payment

    if (result.kind === 'reused') {
      return response.ok({
        reference: payment.notchpayReference,
        authorizationUrl: payment.status === 'complete' ? null : payment.authorizationUrl,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        reused: true,
      })
    }

    return response.created({
      reference: payment.notchpayReference,
      authorizationUrl: payment.authorizationUrl,
      amount: payment.amount,
      currency: payment.currency,
      status: payment.status,
      reused: false,
    })
  }

  /**
   * POST /billing/confirm
   * Retour du client depuis la page NotchPay.
   *
   * Le `status` de l'URL est ignoré : on redemande l'état à l'API. Sans ça,
   * n'importe qui appellerait cet endpoint avec une référence et
   * s'attribuerait un plan.
   */
  async confirm({ auth, request, response }: HttpContext) {
    const organization = await organizationForUser(auth.use('web').getUserOrFail())
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const payload = await request.validateUsing(confirmValidator)

    /**
     * `reference` et `trxref` peuvent désigner la même transaction sous deux
     * identifiants différents : on cherche sur les deux, sans org pour la
     * route de retour (elle est déjà scopée par le tenant de l'utilisateur).
     */
    const payment = await Payment.findByAnyReference(
      [payload.reference, payload.trxref],
      organization.id
    )

    if (!payment) {
      return response.notFound({ error: 'Paiement introuvable' })
    }

    const status = await syncPaymentWithProvider(payment)

    if (status !== 'complete') {
      return response.ok({
        status,
        activated: false,
        message: 'Le paiement n’est pas encore confirmé.',
      })
    }

    if (!payment.planId) {
      return response.unprocessableEntity({ error: 'Plan introuvable pour ce paiement' })
    }

    const plan = await Plan.find(payment.planId)

    if (!plan) {
      return response.unprocessableEntity({ error: 'Plan introuvable pour ce paiement' })
    }

    await PlanService.activate(organization, plan, payment.durationDays)

    await AuditLogService.record({
      organizationId: organization.id,
      actor: auth.use('web').getUserOrFail(),
      action: 'billing.plan_activated',
      resourceType: 'payment',
      resourceId: payment.id,
      description: `Forfait ${plan.name} activé`,
      metadata: {
        planId: plan.id,
        planSlug: plan.slug,
        durationDays: payment.durationDays,
        paymentId: payment.id,
      },
      request,
    })

    return response.ok({
      status,
      activated: true,
      plan: { id: plan.id, name: plan.name, slug: plan.slug },
      expiresAt: organization.planExpiresAt?.toISO() ?? null,
    })
  }

  /**
   * GET /billing/payments/:reference
   * État d'une transaction, pour que le frontend puisse sonder sans
   * déclencher d'activation.
   */
  async showPayment({ auth, params, response }: HttpContext) {
    const organization = await organizationForUser(auth.use('web').getUserOrFail())
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }

    const payment = await Payment.findByAnyReference([String(params.reference)], organization.id)

    if (!payment) {
      return response.notFound({ error: 'Paiement introuvable' })
    }

    const status = await syncPaymentWithProvider(payment)

    return response.ok({
      reference: payment.notchpayReference,
      amount: payment.amount,
      currency: payment.currency,
      status,
      paidAt: payment.paidAt?.toISO() ?? null,
    })
  }

  /**
   * GET /billing/applications/export
   *
   * Volontairement hors du blocage à l'expiration : une organisation qui a
   * payé doit pouvoir récupérer ses données même après la fin de son
   * abonnement. Perdre l'accès à ses propres CV ferait perdre le client.
   */
  async exportApplications({ auth, request, response }: HttpContext) {
    const user = auth.use('web').getUserOrFail()
    const organization = await organizationForUser(user)
    if (!organization) {
      return response.forbidden({ error: 'User does not belong to any organization' })
    }
    const payload = await request.validateUsing(exportApplicationsValidator)

    const accessibleJobIds = await AccessScope.jobIds(user, 'applications.read')
    const { csv, filename } = await buildApplicationsExport({
      organizationId: organization.id,
      accessibleJobIds,
      filters: payload,
    })

    return response
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(UTF8_BOM + csv)
  }
}
