import type Stripe from 'stripe'
import type { Database } from '@/lib/types/supabase'

export function storedStripeStatus(status: Stripe.Subscription.Status): Database['public']['Enums']['subscription_status'] {
  switch (status) {
    case 'active': case 'trialing': case 'past_due': case 'canceled': case 'incomplete': return status
    case 'unpaid': case 'paused': return 'past_due'
    case 'incomplete_expired': return 'canceled'
    default: throw new Error('Unsupported Stripe subscription status')
  }
}

export function remainingPendingPlan(pending: string | null, plan: string, priceId: string | undefined) {
  const standardPrice = process.env.STRIPE_TEAM_MONTHLY_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID
  const standardApplied = (pending === 'team-standard' || pending === 'team-standard-preparing') &&
    plan === 'team' && !!standardPrice && priceId === standardPrice
  return pending === plan || standardApplied ? null : pending
}
