import { recordPaidMaxInvoice } from '@/lib/stripe-max-invoice'
import { finishOwnerRestart } from '@/lib/business-owner-restart'
import { finishOwnerPayment } from '@/lib/business-owner-cutover'
import { currentSubscriptions, subscriptionEnded } from '@/lib/stripe-current-subscription'
import { remainingPendingPlan, storedStripeStatus } from '@/lib/stripe-status'
import { saveStripeEvent } from '@/lib/save-stripe-event'
import { subscriptionPeriod } from '@/lib/stripe-period'
import { headers } from 'next/headers'
import { NextResponse } from 'next/server'
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getStripe, getPlanFromPriceId } from '@/lib/stripe'
import { createAdminClient } from '@/lib/supabase/admin'

export async function POST(request: Request) {
  const stripe = getStripe()
  const supabase = createAdminClient()

  const body = await request.text()
  const signature = (await headers()).get('stripe-signature')

  if (!signature) {
    return NextResponse.json({ error: 'No signature' }, { status: 400 })
  }

  let event: Stripe.Event

  try {
    event = stripe.webhooks.constructEvent(body, signature, process.env.STRIPE_WEBHOOK_SECRET!)
  } catch (err: unknown) {
    console.error('Webhook signature verification failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  try {
    switch (event.type) {
      case 'invoice.paid':
        await recordPaidMaxInvoice(stripe, supabase, event.data.object)
        break
      case 'checkout.session.completed':
        await handleCheckoutComplete(stripe, supabase, event.data.object as Stripe.Checkout.Session, event.created)
        break
      case 'customer.subscription.updated':
        await handleSubscriptionUpdate(stripe, supabase, event.data.object as Stripe.Subscription, event.created)
        break
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(supabase, event.data.object as Stripe.Subscription, event.created)
        break
    }
  } catch (err) {
    // Return 500 so Stripe retries — otherwise a failed DB write would leave
    // the subscription permanently out of sync with billing.
    console.error('Stripe webhook handler failed:', err)
    return NextResponse.json({ error: 'Handler failed' }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}

async function handleCheckoutComplete(stripe: Stripe, supabase: SupabaseClient, session: Stripe.Checkout.Session, eventCreated: number) {
  if (session.metadata?.purpose === 'business_owner_restart') return finishOwnerRestart(stripe,supabase,session)
  if (session.mode === 'setup' && session.metadata?.purpose === 'business_owner_handover') {
    const {offer_id, successor_id} = session.metadata
    if (!offer_id || !successor_id || typeof session.setup_intent !== 'string' || typeof session.customer !== 'string') {
      throw new Error('Incomplete handover confirmation')
    }
    const intent = await stripe.setupIntents.retrieve(session.setup_intent)
    if (intent.status !== 'succeeded' || intent.customer !== session.customer || intent.usage !== 'off_session' ||
        intent.metadata?.offer_id !== offer_id || intent.metadata.successor_id !== successor_id || typeof intent.payment_method !== 'string') {
      throw new Error('Payment confirmation mismatch')
    }
    const result = await supabase.from('business_owner_offers').update({
      setup_intent_id:intent.id, payment_customer_id:session.customer, payment_method_id:intent.payment_method,
      payment_confirmed_at:new Date(eventCreated*1000).toISOString(),
    }).eq('id',offer_id).eq('successor_id',successor_id).not('accepted_at','is',null)
      .gt('renewal_at',new Date().toISOString()).is('payment_confirmed_at',null)
    if (result.error) throw result.error
    await finishOwnerPayment(stripe,supabase,offer_id,intent.id)
    return
  }
  const userId = session.metadata?.user_id
  if (!userId) return

  const subscriptionId = session.subscription as string
  const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id
  if (!customerId) throw new Error('Checkout customer missing')
  const companyId = session.metadata?.company_id || null

  const {data: local, error: localError} = await supabase.from('subscriptions')
    .select('updated_at, stripe_subscription_id').eq('user_id', userId).eq('stripe_customer_id', customerId).single()
  if (localError || !local?.updated_at) throw localError || new Error('Checkout subscription version unavailable')

  // Fetch the Stripe subscription for period details
  const stripeSub = await stripe.subscriptions.retrieve(subscriptionId)
  const subscriptionCustomer = typeof stripeSub.customer === 'string' ? stripeSub.customer : stripeSub.customer.id
  if (subscriptionCustomer !== customerId) throw new Error('Checkout customer mismatch')
  if (local.stripe_subscription_id && local.stripe_subscription_id !== subscriptionId) {
    const tracked = await stripe.subscriptions.retrieve(local.stripe_subscription_id)
    const trackedCustomer = typeof tracked.customer === 'string' ? tracked.customer : tracked.customer.id
    if (trackedCustomer !== customerId) throw new Error('Tracked subscription customer mismatch')
    if (!Number.isSafeInteger(tracked.created) || !Number.isSafeInteger(stripeSub.created)) {
      throw new Error('Subscription creation order unavailable')
    }
    if (tracked.created > stripeSub.created) return // Delayed checkout for a replaced subscription.
    if (tracked.created === stripeSub.created) {
      // Terminal subscriptions cannot become current again. Resolve a timestamp
      // tie only when this replacement is the customer's sole remaining contract.
      if (subscriptionEnded(stripeSub.status)) return
      if (subscriptionEnded(tracked.status)) {
        const candidates = await currentSubscriptions(stripe, customerId)
        if (candidates.length !== 1 || candidates[0].id !== subscriptionId) {
          throw new Error('Conflicting subscriptions require review')
        }
      }
    }
    if (!subscriptionEnded(tracked.status)) {
      throw new Error('Conflicting subscriptions require review')
    }
  }
  const plan = ['active', 'trialing'].includes(stripeSub.status)
    ? getPlanFromPriceId(stripeSub.items.data[0]?.price.id) : 'free'
  if (plan === 'team') {
    const { data: owner, error: ownerError } = await supabase.from('company_members')
      .select('company_id').eq('user_id', userId).eq('role', 'owner').is('removed_at', null).single()
    if (ownerError || !owner || !companyId || owner.company_id !== companyId) throw new Error('Business owner mismatch')
  }

  await saveStripeEvent(supabase, { userId, customerId, expectedUpdatedAt: local.updated_at }, {
      plan,
      status: storedStripeStatus(stripeSub.status),
      stripe_subscription_id: subscriptionId,
      stripe_price_id: stripeSub.items.data[0]?.price.id || null,
      ...subscriptionPeriod(stripeSub),
      admin_override: false,
      ...(companyId ? { company_id: companyId } : {}),
    }, eventCreated)
}

async function handleSubscriptionUpdate(stripe: Stripe, supabase: SupabaseClient, subscription: Stripe.Subscription, eventCreated: number) {
  const customerId = subscription.customer as string

  const { data: sub, error: lookupError } = await supabase
    .from('subscriptions')
    .select('user_id, stripe_subscription_id, updated_at')
    .eq('stripe_customer_id', customerId)
    .single()

  if (lookupError) throw lookupError
  if (!sub || sub.stripe_subscription_id !== subscription.id) return

  if (!sub.updated_at) throw new Error('Subscription version unavailable')

  // Stripe can deliver snapshots out of order, including events in the same second.
  // Fetch current state rather than applying the older event payload.
  subscription = await stripe.subscriptions.retrieve(subscription.id)
  const latestCustomer = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id
  if (latestCustomer !== customerId) throw new Error('Subscription customer mismatch')

  const isActive = ['active', 'trialing'].includes(subscription.status)
  const priceId = subscription.items.data[0]?.price.id
  const plan = isActive ? getPlanFromPriceId(priceId) : 'free'

  // Clear pending_plan when the plan actually changes (scheduled downgrade completed)
  const { data: currentSub, error: currentError } = await supabase
    .from('subscriptions')
    .select('plan, pending_plan')
    .eq('user_id', sub.user_id)
    .single()

  if (currentError || !currentSub) throw currentError || new Error('Subscription state unavailable')
  const pending = currentSub.pending_plan
  const pendingPlan = remainingPendingPlan(pending, plan, priceId)

  await saveStripeEvent(supabase, { userId: sub.user_id, subscriptionId: subscription.id, expectedUpdatedAt: sub.updated_at }, {
      plan,
      status: storedStripeStatus(subscription.status),
      stripe_price_id: priceId || null,
      ...subscriptionPeriod(subscription),
      cancel_at_period_end: subscription.cancel_at_period_end,
      pending_plan: pendingPlan ?? null,
      admin_override: false,
    }, eventCreated)
}

async function handleSubscriptionDeleted(supabase: SupabaseClient, subscription: Stripe.Subscription, eventCreated: number) {
  const customerId = subscription.customer as string

  const { data: sub, error: lookupError } = await supabase
    .from('subscriptions')
    .select('user_id, stripe_subscription_id, updated_at')
    .eq('stripe_customer_id', customerId)
    .single()

  if (lookupError) throw lookupError
  if (!sub || sub.stripe_subscription_id !== subscription.id) return

  if (!sub.updated_at) throw new Error('Subscription version unavailable')

  await saveStripeEvent(supabase, { userId: sub.user_id, subscriptionId: subscription.id, expectedUpdatedAt: sub.updated_at }, {
      plan: 'free',
      status: 'canceled',
      stripe_subscription_id: null,
      stripe_price_id: null,
      cancel_at_period_end: false,
      admin_override: false,
    }, eventCreated)
}
