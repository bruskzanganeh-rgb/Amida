import type Stripe from 'stripe'

export function subscriptionEnded(status: Stripe.Subscription.Status) {
  return status === 'canceled' || status === 'incomplete_expired'
}

// Stop at two: callers only need to distinguish none, one, or a billing conflict.
export async function currentSubscriptions(stripe: Stripe, customer: string) {
  const candidates: Stripe.Subscription[] = []
  for await (const subscription of stripe.subscriptions.list({customer, status:'all', limit:100})) {
    if (subscriptionEnded(subscription.status)) continue
    candidates.push(subscription)
    if (candidates.length === 2) break
  }
  return candidates
}
