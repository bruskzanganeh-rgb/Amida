import { saveSubscription } from '@/lib/save-subscription'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { NextResponse } from 'next/server'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { success: rl } = rateLimit(`cancel-downgrade:${user.id}`, 5, 60_000)
  if (!rl) return rateLimitResponse()

  const { data: sub, error: subscriptionError } = await supabase
    .from('subscriptions')
    .select('stripe_subscription_id, stripe_customer_id, pending_plan')
    .eq('user_id', user.id)
    .single()

  if (subscriptionError) return NextResponse.json({ error: 'Could not load subscription' }, { status: 503 })

  if (!sub?.stripe_subscription_id || !sub.pending_plan) {
    return NextResponse.json({ error: 'No pending downgrade' }, { status: 400 })
  }

  if (sub.pending_plan === 'team-standard-preparing') {
    return NextResponse.json({error:'Finish scheduling the plan change before cancelling it'}, {status:409})
  }

  try {
    // Find and cancel the subscription schedule
    const stripe = getStripe()
    const stripeSub = await stripe.subscriptions.retrieve(sub.stripe_subscription_id)

    const customerId = typeof stripeSub.customer === 'string' ? stripeSub.customer : stripeSub.customer.id
    if (!sub.stripe_customer_id || customerId !== sub.stripe_customer_id) {
      return NextResponse.json({ error: 'Could not verify subscription ownership' }, { status: 409 })
    }

    if (stripeSub.schedule) {
      const scheduleId = typeof stripeSub.schedule === 'string' ? stripeSub.schedule : stripeSub.schedule.id

      await stripe.subscriptionSchedules.release(scheduleId)
    }

    // Clear pending_plan in DB
    await saveSubscription(user.id, { pending_plan: null })

    return NextResponse.json({ success: true })
  } catch (err: unknown) {
    console.error('Cancel downgrade error:', err)
    const message = err instanceof Error ? err.message : 'Failed to cancel downgrade'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
