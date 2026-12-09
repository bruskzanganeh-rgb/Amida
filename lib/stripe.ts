import { subscriptionPlan } from '@/lib/stripe-prices'
import Stripe from 'stripe'

let _stripe: Stripe | null = null

export function getStripe(): Stripe {
  if (!_stripe) {
    _stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
      apiVersion: '2026-01-28.clover',
    })
  }
  return _stripe
}

export function getPlanFromPriceId(priceId: string | undefined | null): 'pro' | 'team' {
  const plan = priceId ? subscriptionPlan(priceId) : null
  if (!plan) throw new Error('Unrecognized Stripe price')
  return plan
}
