import Organization from '#models/organization'
import Plan from '#models/plan'
import type Payment from '#models/payment'
import PlanService from '#services/plan_service'
import NotchPayService, { NotchPayError } from '#services/notchpay_service'

/** Référence interne non devinable, liée à l'organisation. */
export function buildOrderReference(organizationId: string): string {
  const short = organizationId.replace(/-/g, '').slice(0, 8)
  const random = Math.random().toString(36).slice(2, 10)
  return `kor_${short}_${random}`
}

/**
 * Recale une transaction sur l'état réel côté NotchPay et active le forfait
 * s'il vient d'être payé. Idempotent : appelé par `confirm`, `showPayment`,
 * `checkout` et le webhook.
 */
export async function syncPaymentWithProvider(payment: Payment): Promise<string> {
  if (!payment.notchpayReference) {
    throw new NotchPayError('Référence NotchPay absente pour ce paiement.', 500)
  }

  const transaction = await NotchPayService.retrievePayment(payment.notchpayReference)
  const previousStatus = payment.status

  // Statut et `paid_at` (dates ISO 8601) portés par le modèle, partagés avec
  // le webhook : une seule conversion, un seul filtre de statuts.
  const status = payment.applyProviderTransaction(transaction)
  payment.payload = transaction
  await payment.save()

  if (status === 'complete' && previousStatus !== 'complete') {
    const plan = await Plan.find(payment.planId)

    if (plan) {
      const organization = await Organization.find(payment.organizationId)
      if (organization) {
        await PlanService.activate(organization, plan, payment.durationDays)
      }
    }
  }

  return status
}
