import { DateTime } from 'luxon'
import logger from '@adonisjs/core/services/logger'
import type Organization from '#models/organization'
import Payment from '#models/payment'
import Plan from '#models/plan'
import type User from '#models/user'
import PlanService, { type BillingPeriod, type PlanUsageConflict } from '#services/plan_service'
import NotchPayService, { NotchPayError, isNotchPayPaymentStatus } from '#services/notchpay_service'
import { buildOrderReference, syncPaymentWithProvider } from '#services/payment_service'

type CheckoutFailure =
  | { kind: 'plan_not_found' }
  | { kind: 'forbidden'; error: string; contactEmail: string | null }
  | { kind: 'usage_conflict'; conflict: PlanUsageConflict }
  | { kind: 'provider_error'; status: 502 | 503 | 422; error: string; code?: string }

export type CheckoutResult =
  CheckoutFailure | { kind: 'reused'; payment: Payment } | { kind: 'created'; payment: Payment }

/**
 * Crée (ou réutilise) la transaction NotchPay d'un changement de forfait.
 *
 * Toutes les décisions métier (montant, durée, quotas, réutilisation d'un
 * paiement en attente) vivent ici ; le contrôleur se contente de traduire le
 * résultat en réponse HTTP.
 */
export async function initiateCheckout(options: {
  organization: Organization
  user: User
  planId: string
  period?: BillingPeriod
  phone?: string | null
}): Promise<CheckoutResult> {
  const { organization, user } = options
  const plan = await Plan.find(options.planId)

  if (!plan || !plan.isActive) {
    return { kind: 'plan_not_found' }
  }

  if (!plan.isPublic || plan.priceXaf === null) {
    return {
      kind: 'forbidden',
      error: 'Ce plan n’est pas achetable en ligne. Contactez-nous pour un devis.',
      contactEmail: plan.contactEmail,
    }
  }

  /**
   * Montant et durée viennent du plan, jamais du payload. `null` = cette
   * formule n'existe pas pour ce forfait (pas d'offre annuelle, par exemple).
   */
  const period = options.period ?? 'monthly'
  const terms = PlanService.checkoutTerms(plan, period)

  if (!terms) {
    return {
      kind: 'forbidden',
      error: 'Cette formule n’est pas disponible pour ce forfait. Contactez-nous.',
      contactEmail: plan.contactEmail,
    }
  }

  /**
   * Un forfait inférieur ne doit pas être achetable si l'organisation
   * dépasse déjà ses limites (postes actifs ou membres) : on demande de
   * réduire l'usage avant de changer de forfait.
   */
  const usageConflict = await PlanService.checkPlanUsage(organization, plan)
  if (usageConflict) {
    return { kind: 'usage_conflict', conflict: usageConflict }
  }

  /**
   * Une seule transaction en cours à la fois : évite d'accumuler des
   * paiements partiels si le client reclique sur « payer ».
   *
   * Le filtre est volontairement strict, car réutiliser n'importe quel
   * paiement en attente bloquait définitivement les suivants :
   * - même forfait, sinon on renvoie le client vers un autre montant ;
   * - moins de 3 h, durée de vie d'une transaction chez NotchPay : au-delà,
   *   le lien est mort et le client ne pourrait plus payer ;
   * - toujours `pending` après resynchronisation, sinon on renvoie vers une
   *   transaction abandonnée.
   */
  const reusable = await Payment.query()
    .where('organization_id', organization.id)
    .where('plan_id', plan.id)
    .where('duration_days', terms.durationDays)
    .whereIn('status', ['pending', 'processing'])
    .where('created_at', '>', DateTime.now().minus({ hours: 3 }).toSQL()!)
    .orderBy('created_at', 'desc')
    .first()

  if (reusable?.authorizationUrl) {
    /**
     * Le statut en base peut être en retard (webhook non reçu ou non
     * configuré) : on redemande l'état réel avant de renvoyer le lien.
     * NotchPay injoignable = on réutilise le lien existant, une création
     * échouerait de la même façon.
     */
    try {
      await syncPaymentWithProvider(reusable)
    } catch (error) {
      logger.warn(
        { err: error, paymentId: reusable.id },
        'Resynchronisation du paiement impossible, réutilisation du lien existant'
      )
    }

    /**
     * Déjà payé : le forfait vient d'être activé par la resynchronisation.
     * Renvoyer l'URL de la page NotchPay ferait payer une seconde fois.
     */
    if (
      reusable.status === 'complete' ||
      reusable.status === 'pending' ||
      reusable.status === 'processing'
    ) {
      return { kind: 'reused', payment: reusable }
    }
  }

  try {
    /**
     * Référence générée une seule fois : c'est celle qu'on envoie à NotchPay
     * et qui revient dans le callback (`trxref`). L'ancien code en générait
     * une seconde pour la colonne `order_reference`, donc la valeur stockée
     * ne correspondait à rien de ce que NotchPay pouvait renvoyer.
     */
    const orderReference = buildOrderReference(organization.id)
    const customerName = `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.email
    const customerPhone = options.phone ?? organization.phone ?? null

    const created = await NotchPayService.createPayment({
      amount: terms.amount,
      currency: 'XAF',
      customer: {
        name: customerName,
        email: user.email,
        phone: customerPhone,
      },
      description: `KoraHire : forfait ${plan.name}${period === 'yearly' ? ' (12 mois)' : ''}`,
      reference: orderReference,
      metadata: {
        organizationId: organization.id,
        planId: plan.id,
        planSlug: plan.slug,
        period,
      },
    })

    const payment = await Payment.create({
      organizationId: organization.id,
      planId: plan.id,
      /**
       * `id` est l'identifiant NotchPay de la transaction, `orderReference`
       * le nôtre : les deux sont conservés, car le retour du client peut
       * porter l'un ou l'autre (cf. `Payment.findByAnyReference`).
       */
      notchpayReference: created.transaction.id ?? created.transaction.reference,
      orderReference,
      amount: terms.amount,
      currency: 'XAF',
      durationDays: terms.durationDays,
      // Un statut hors contrainte ferait échouer l'insertion : on retombe sur
      // `pending`, la resynchronisation corrigera le tir.
      status: isNotchPayPaymentStatus(created.transaction.status)
        ? created.transaction.status
        : 'pending',
      authorizationUrl: created.authorizationUrl,
      customerName,
      customerEmail: user.email,
      customerPhone,
      payload: created.transaction,
    })

    return { kind: 'created', payment }
  } catch (error) {
    if (!(error instanceof NotchPayError)) throw error

    /**
     * Tracé systématiquement : sans cela, une clé absente ou refusée se
     * présentait au client comme un simple « réessayez » et personne ne
     * pouvait voir la cause côté serveur.
     */
    logger.error(
      { statusCode: error.statusCode, code: error.code, body: error.body },
      'Création du paiement NotchPay impossible'
    )

    // Erreur de notre côté : un 422 laisserait croire à une saisie fautive.
    if (error.code === 'not_configured' || error.statusCode === 401 || error.statusCode === 403) {
      return {
        kind: 'provider_error',
        status: 502,
        error: 'Le paiement en ligne est indisponible. Contactez le support.',
        code: 'payment_provider_misconfigured',
      }
    }

    if (error.code === 'unreachable' || error.statusCode >= 500) {
      return {
        kind: 'provider_error',
        status: 503,
        error: 'Le service de paiement est momentanément indisponible. Réessayez dans un instant.',
      }
    }

    return {
      kind: 'provider_error',
      status: 422,
      error: 'Le paiement n’a pas pu être initialisé. Vérifiez le numéro saisi et réessayez.',
    }
  }
}
