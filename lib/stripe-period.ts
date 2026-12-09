import type Stripe from 'stripe'

export function subscriptionPeriod(subscription: Stripe.Subscription) {
  const item = subscription.items.data[0]
  if (!item || !Number.isSafeInteger(item.current_period_start) || !Number.isSafeInteger(item.current_period_end) ||
      item.current_period_start <= 0 || item.current_period_end <= item.current_period_start) {
    throw new Error('Stripe subscription period is missing or invalid')
  }
  return {
    current_period_start: new Date(item.current_period_start * 1000).toISOString(),
    current_period_end: new Date(item.current_period_end * 1000).toISOString(),
  }
}
