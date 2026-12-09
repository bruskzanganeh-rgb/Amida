import { currentSubscriptions, subscriptionEnded } from '@/lib/stripe-current-subscription'
import { saveSubscription } from '@/lib/save-subscription'
import { createClient } from '@/lib/supabase/server'
import { getStripe, getPlanFromPriceId } from '@/lib/stripe'
import { subscriptionPeriod } from '@/lib/stripe-period'
import { remainingPendingPlan, storedStripeStatus } from '@/lib/stripe-status'
import { NextResponse } from 'next/server'

export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: subscription, error } = await supabase.from('subscriptions')
    .select('stripe_customer_id, stripe_subscription_id, admin_override, pending_plan, updated_at')
    .eq('user_id', user.id).single()
  if (error || !subscription) return NextResponse.json({ error: 'Could not load subscription' }, { status: 503 })
  if (!subscription.stripe_customer_id) return NextResponse.json({ synced: false, reason: 'No Stripe customer' })

  try {
    if (!subscription.updated_at) throw new Error('Subscription version unavailable')
    const stripe = getStripe()
    let current
    if (subscription.stripe_subscription_id) {
      current = await stripe.subscriptions.retrieve(subscription.stripe_subscription_id)
      const customer = typeof current.customer === 'string' ? current.customer : current.customer.id
      if (customer !== subscription.stripe_customer_id) throw new Error('Subscription customer mismatch')
    }
    if (!current || subscriptionEnded(current.status)) {
      const candidates = await currentSubscriptions(stripe, subscription.stripe_customer_id)
      if (candidates.length > 1) return NextResponse.json({ error: 'Multiple subscriptions require review' }, { status: 409 })
      current = candidates[0] ?? current
    }
    if (!current) return NextResponse.json({ synced: false, reason: 'No current subscription in Stripe' })
    const customer = typeof current.customer === 'string' ? current.customer : current.customer.id
    if (customer !== subscription.stripe_customer_id) throw new Error('Subscription customer mismatch')
    const priceId = current.items.data[0]?.price.id
    const paid = ['active', 'trialing'].includes(current.status)
    const plan = paid ? getPlanFromPriceId(priceId) : 'free'
    if (plan === 'team') {
      const {data: membership, error: membershipError} = await supabase.from('company_members')
        .select('role').eq('user_id', user.id).is('removed_at', null).maybeSingle()
      if (membershipError || membership?.role !== 'owner') return NextResponse.json({error:'Could not verify Business ownership'}, {status:403})
    }
    await saveSubscription(user.id, {
      status: storedStripeStatus(current.status),
      stripe_subscription_id: current.id,
      stripe_price_id: priceId || null,
      ...(subscription.pending_plan && remainingPendingPlan(subscription.pending_plan, plan, priceId) === null
        ? {pending_plan: null} : {}),
      ...subscriptionPeriod(current),
      cancel_at_period_end: current.cancel_at_period_end,
      ...(!subscription.admin_override ? {plan} : {}),
    }, subscription.updated_at)
    return NextResponse.json({synced: true, plan, admin_override: !!subscription.admin_override})
  } catch {
    return NextResponse.json({error:'Could not synchronize subscription. Please try again.'}, {status:503})
  }
}
