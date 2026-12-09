import { purchaseReservation, refreshStripeCheckout } from '@/lib/purchase-reservation'
import { currentBillingProvider } from '@/lib/subscription-provider'
import { createOrReuseCheckout, ExistingCheckoutSubscriptionError } from '@/lib/stripe-checkout'
import { checkoutPlan } from '@/lib/stripe-prices'
import { saveSubscription } from '@/lib/save-subscription'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { NextResponse } from 'next/server'
import { createCheckoutSchema } from '@/lib/schemas/stripe'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for') || 'unknown'
  const { success } = rateLimit(`checkout:${ip}`, 5, 60_000)
  if (!success) return rateLimitResponse()
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = createCheckoutSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid data' }, { status: 400 })
  }

  const { priceId, plan, trial } = parsed.data
  if (checkoutPlan(priceId) !== plan) {
    return NextResponse.json({ error: 'Price does not match an available plan' }, { status: 400 })
  }

  // For team plan, verify the user is a company owner
  let companyId: string | undefined
  if (plan === 'team') {
    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('company_id, role')
      .eq('user_id', user.id)
      .is('removed_at', null)
      .maybeSingle()

    if (membershipError) return NextResponse.json({ error: 'Could not verify company ownership' }, { status: 500 })

    if (!membership || membership.role !== 'owner') {
      return NextResponse.json({ error: 'Only company owners can subscribe to team plan' }, { status: 403 })
    }
    companyId = membership.company_id
  }

  const attempt = crypto.randomUUID()
  let released = false
  try {
    if (!await purchaseReservation('prepare', user.id, attempt, 'stripe')) {
      return NextResponse.json({ error: 'Another purchase is in progress. Finish it before starting a new checkout.' }, { status: 409 })
    }
  } catch {
    return NextResponse.json({ error: 'Could not verify the purchase in progress' }, { status: 503 })
  }
  try {
    // Get or create Stripe customer
    const { data: subscription, error: subscriptionError } = await supabase
      .from('subscriptions')
      .select('stripe_customer_id, stripe_subscription_id, status, payment_provider')
      .eq('user_id', user.id)
      .single()

    if (subscriptionError || !subscription) {
      return NextResponse.json({ error: 'Could not load subscription' }, { status: 500 })
    }
    if (subscription && currentBillingProvider(subscription) === 'apple') {
      return NextResponse.json({ error: 'Manage your existing subscription in the App Store' }, { status: 409 })
    }
    if (subscription.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(subscription.status)) {
      return NextResponse.json({ error: 'Use plan settings to change your existing subscription' }, { status: 409 })
    }

    try {
      let customerId = subscription?.stripe_customer_id
  
      if (!customerId) {
        const customer = await getStripe().customers.create({
          email: user.email,
          metadata: { user_id: user.id },
        }, { idempotencyKey: `amida-customer-${user.id}` })
        customerId = customer.id
  
        await saveSubscription(user.id, { stripe_customer_id: customerId })
      }
  
      // Opening Checkout creates a customer even when the musician leaves without buying.
      if (trial) {
        const ineligible = plan !== 'pro' || subscription.stripe_subscription_id || subscription.status === 'canceled'
        const previous = !ineligible && subscription.stripe_customer_id
          ? await getStripe().subscriptions.list({ customer: customerId, status: 'all', limit: 1 })
          : null
        if (ineligible || previous?.data.length) {
          return NextResponse.json({ error: 'This account is no longer eligible for a free trial. Review the paid plan before continuing.' }, { status: 409 })
        }
      }
  
      // Create Checkout Session
      const session = await createOrReuseCheckout(getStripe(), {
        customer: customerId,
        mode: 'subscription',
        payment_method_types: ['card'],
        line_items: [{ price: priceId, quantity: 1 }],
        ...(trial ? { subscription_data: { trial_period_days: 14 } } : {}),
        success_url: `${process.env.NEXT_PUBLIC_APP_URL}/settings?upgrade=success`,
        cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/settings?upgrade=canceled`,
        metadata: {
          user_id: user.id,
          trial_days: trial ? '14' : '0',
          plan: plan || 'pro',
          ...(companyId ? { company_id: companyId } : {}),
        },
      }, user.id, () => refreshStripeCheckout(user.id, attempt))
  
      // A stalled worker must never hand out its URL after a later purchase
      // attempt took over. Stripe now owns the open checkout and its expiry.
      await refreshStripeCheckout(user.id, attempt)
      const owned = await purchaseReservation('release', user.id, attempt, 'stripe')
      released = true
      if (!owned) return NextResponse.json({error:'Checkout changed. Please reopen your plan settings.'},{status:409})
      return NextResponse.json({ url: session.url })
    } catch (error: unknown) {
      if (error instanceof ExistingCheckoutSubscriptionError) {
        return NextResponse.json({ code: 'subscription_exists', error: 'Your subscription is already being processed. Refresh your plan settings before trying again.' }, { status: 409 })
      }
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
      if (code === 'idempotency_key_in_use') {
        return NextResponse.json({ code: 'checkout_in_progress', error: 'Checkout is being prepared. Please try again in a moment.' }, { status: 409, headers: { 'Retry-After': '2' } })
      }
      return NextResponse.json({ code: 'checkout_unavailable', error: 'Could not open checkout. Please try again.' }, { status: 503 })
    }
  } finally {
    if (!released) await purchaseReservation('release', user.id, attempt, 'stripe')
  }
}
