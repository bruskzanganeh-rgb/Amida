import { saveSubscription } from '@/lib/save-subscription'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { NextResponse } from 'next/server'

export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: subscription, error: subscriptionError } = await supabase
    .from('subscriptions')
    .select('stripe_subscription_id, stripe_customer_id')
    .eq('user_id', user.id)
    .single()

  if (subscriptionError || !subscription) {
    return NextResponse.json({ error: 'Could not load subscription. Please try again.' }, { status: 503 })
  }

  try {
    if (!subscription.stripe_subscription_id) {
      // Admin-set Pro (no Stripe subscription) — downgrade directly
      await saveSubscription(user.id, { plan: 'free', status: 'active', cancel_at_period_end: false })
      return NextResponse.json({ success: true })
    }
  
    const stripe = getStripe()
    const current = await stripe.subscriptions.retrieve(subscription.stripe_subscription_id)
    const customerId = typeof current.customer === 'string' ? current.customer : current.customer.id
    if (!subscription.stripe_customer_id || customerId !== subscription.stripe_customer_id) {
      return NextResponse.json({ error: 'Could not verify subscription ownership' }, { status: 409 })
    }
    await stripe.subscriptions.update(subscription.stripe_subscription_id, {
      cancel_at_period_end: true,
    })
  
    await saveSubscription(user.id, { cancel_at_period_end: true })
  
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Could not update subscription. Please try again.' }, { status: 503 })
  }
}
