import { assertApplePurchaseConfigured } from '@/lib/apple-iap-verification'
import { purchaseReservation } from '@/lib/purchase-reservation'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'
import { currentSubscriptions } from '@/lib/stripe-current-subscription'
import { currentBillingProvider } from '@/lib/subscription-provider'

export async function POST(request: Request) {
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in before purchasing' }, { status: 401 })

  const attempt = request.headers.get('X-Purchase-Attempt')
  if (!attempt || !isPurchaseAttempt(attempt)) return NextResponse.json({ error:'Invalid purchase attempt' }, {status:400})
  const phase = request.headers.get('X-Purchase-Phase')
  if (phase && phase !== 'prepare' && phase !== 'activate') {
    return NextResponse.json({error:'Invalid purchase phase'},{status:400})
  }
  try {
    assertApplePurchaseConfigured()
  } catch {
    return NextResponse.json({error:'App Store purchases are temporarily unavailable. Please try again later.'},{status:503})
  }
  if (phase !== 'activate') {
    try {
      if (!await purchaseReservation(phase === 'prepare' ? 'prepare' : 'reserve', user.id, attempt, 'apple')) {
        return NextResponse.json({error:'Another purchase is in progress. Finish it before starting a new purchase.'},{status:409})
      }
    } catch { return NextResponse.json({error:'Could not check the purchase in progress'},{status:503}) }
  }
  let allowed = false
  try {
    const { data, error } = await client.from('subscriptions')
      .select('status,payment_provider,stripe_subscription_id,stripe_customer_id').eq('user_id', user.id).single()
    const unavailable = () => NextResponse.json({ error: 'Could not verify your subscription. Please try again.' }, { status: 503 })
    const conflict = () => NextResponse.json({ error: 'You have a web subscription or an open checkout. Review it before buying in the App Store.' }, { status: 409 })
    if (error || !data) return unavailable()
    if (currentBillingProvider(data) === 'stripe') return conflict()
    if (data.stripe_customer_id) {
      try {
        const stripe = getStripe()
        if ((await currentSubscriptions(stripe, data.stripe_customer_id)).length) return conflict()
        for await (const session of stripe.checkout.sessions.list({ customer: data.stripe_customer_id, status: 'open', limit: 100 })) {
          if (session.mode === 'subscription') return conflict()
        }
      } catch { return unavailable() }
    }
    if (phase === 'activate') {
      // The eligibility lookup may outlive the preparation. Fence it only now,
      // immediately before granting permission to open the store sheet.
      try {
        if (!await purchaseReservation('activate',user.id,attempt,'apple')) {
          return NextResponse.json({error:'The purchase check expired. Please try again.'},{status:409})
        }
      } catch { return unavailable() }
    }
    allowed = true
    return NextResponse.json({ allowed: true, userId: user.id }, { headers: { 'Cache-Control': 'no-store' } })
  } finally {
    if (phase !== 'activate' && !allowed) await purchaseReservation('release',user.id,attempt,'apple')
  }
}

export async function DELETE(request: Request) {
  const attempt = request.headers.get('X-Purchase-Attempt')
  if (!attempt || !isPurchaseAttempt(attempt)) return NextResponse.json({error:'Invalid attempt'},{status:400})
  const client = await createClient()
  const {data:{user}} = await client.auth.getUser()
  if (!user) return NextResponse.json({error:'Sign in before purchasing'},{status:401})
  await purchaseReservation('release',user.id,attempt,'apple')
  return NextResponse.json({released:true})
}

function isPurchaseAttempt(value: string) {
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
}
