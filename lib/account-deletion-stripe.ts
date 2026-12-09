import type Stripe from 'stripe'

type BillingIdentity = { subscriptionId: string; customerId: string }

function verifiedSubscription(subscription: Stripe.Subscription, expected: BillingIdentity) {
  const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id
  if (subscription.id !== expected.subscriptionId || customerId !== expected.customerId) {
    throw new Error('Subscription ownership could not be verified')
  }
  return subscription
}

/** Only confirms cancellation of the tracked subscription, not readiness to delete
 * the account. The deletion workflow must still reconcile other billing objects,
 * persist its progress, and clean up storage/database/authentication safely. */
export async function cancelTrackedSubscriptionForDeletion(
  stripe: Pick<Stripe, 'subscriptions'>,
  expected: BillingIdentity,
) {
  if (!expected.subscriptionId || !expected.customerId) throw new Error('Billing identity required')
  const current = verifiedSubscription(await stripe.subscriptions.retrieve(expected.subscriptionId), expected)
  if (current.status !== 'canceled') {
    try {
      // Do not generate a final invoice or a proration during account deletion.
      verifiedSubscription(await stripe.subscriptions.cancel(expected.subscriptionId, {
        invoice_now: false,
        prorate: false,
      }), expected)
    } catch (error) {
      // A transport error may occur after Stripe committed the cancellation.
      // Re-read the same owned subscription before deciding whether to retry.
      const afterError = verifiedSubscription(await stripe.subscriptions.retrieve(expected.subscriptionId), expected)
      if (afterError.status !== 'canceled') throw error
    }
  }
  const confirmed = verifiedSubscription(await stripe.subscriptions.retrieve(expected.subscriptionId), expected)
  if (confirmed.status !== 'canceled') throw new Error('Subscription cancellation is not confirmed')
  return { subscriptionId: confirmed.id, customerId: expected.customerId, status: 'canceled' as const }
}
