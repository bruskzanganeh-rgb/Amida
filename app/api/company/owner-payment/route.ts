import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getStripe } from '@/lib/stripe'
import { formatBillingPrice } from '@/lib/billing-prices'
import { subscriptionPlan } from '@/lib/stripe-prices'

export async function POST(request: Request) {
  const client = await createClient()
  const {data:{user}} = await client.auth.getUser()
  if (!user) return NextResponse.json({error:'Unauthorized'},{status:401})
  const body = await request.json().catch(()=>null)
  if (typeof body?.offer !== 'string') return NextResponse.json({error:'Missing offer'},{status:400})
  const admin = createAdminClient()
  const {data:offer,error} = await admin.from('business_owner_offers').select('*').eq('id',body.offer).eq('successor_id',user.id).maybeSingle()
  if (error || !offer?.accepted_at || offer.payment_confirmed_at || Date.parse(offer.renewal_at)<=Date.now())
    return NextResponse.json({error:'Offer unavailable'},{status:409})
  const [members, source, successor] = await Promise.all([
    admin.from('company_members').select('role,user_id').eq('company_id',offer.company_id).in('user_id',[user.id,offer.owner_id]).is('removed_at',null),
    admin.from('subscriptions').select('stripe_customer_id,stripe_subscription_id').eq('user_id',offer.owner_id).single(),
    admin.from('subscriptions').select('stripe_customer_id,stripe_subscription_id,payment_provider,status').eq('user_id',user.id).single(),
  ])
  if (members.error || source.error || successor.error || !members.data?.some(m=>m.role==='owner' && m.user_id===offer.owner_id) ||
      !members.data?.some(m=>m.role==='member' && m.user_id===user.id) || source.data?.stripe_subscription_id!==offer.source_subscription ||
      successor.data?.stripe_subscription_id || successor.data?.payment_provider==='apple' ||
      subscriptionPlan(offer.price_id)!=='team') return NextResponse.json({error:'Review current billing and team membership'},{status:409})
  try {
    const stripe = getStripe()
    const original = await stripe.subscriptions.retrieve(offer.source_subscription)
    const item = original.items.data[0]
    if (original.customer!==source.data.stripe_customer_id || original.status!=='active' || original.cancel_at_period_end || original.schedule ||
        original.items.data.length!==1 || item.price.id!==offer.price_id || item.quantity!==1 ||
        item.current_period_end*1000!==Date.parse(offer.renewal_at) || !item.price.unit_amount || !item.price.recurring)
      return NextResponse.json({error:'Billing terms changed'},{status:409})
    const amount = formatBillingPrice({amount:item.price.unit_amount,currency:item.price.currency},'en')
    const date = offer.renewal_at.slice(0,10)
    let customer = successor.data?.stripe_customer_id
    if (!customer) {
      const created = await stripe.customers.create({email:user.email,metadata:{user_id:user.id}},
        {idempotencyKey:'amida-customer-'+user.id})
      const saved = await admin.from('subscriptions').update({stripe_customer_id:created.id})
        .eq('user_id',user.id).is('stripe_customer_id',null).is('stripe_subscription_id',null).select('id').maybeSingle()
      if (saved.error || !saved.data) return NextResponse.json({error:'Billing account changed. Please retry.'},{status:409})
      customer = created.id
    }
    const identity = await stripe.customers.retrieve(customer)
    if (customer===original.customer || identity.deleted || identity.metadata.user_id!==user.id)
      throw new Error('Separate verified customer required')
    const session = await stripe.checkout.sessions.create({
      mode:'setup',currency:item.price.currency,payment_method_types:['card'],
      customer,
      metadata:{purpose:'business_owner_handover',offer_id:offer.id,successor_id:user.id},
      setup_intent_data:{metadata:{offer_id:offer.id,successor_id:user.id}},
      custom_text:{submit:{message:`Confirm your own payment method for Business: ${amount} per ${item.price.recurring.interval} from ${date} UTC, subject to applicable taxes. Nothing is charged today.`}},
      success_url:process.env.NEXT_PUBLIC_APP_URL+'/settings?tab=team',cancel_url:process.env.NEXT_PUBLIC_APP_URL+'/settings?tab=team',
    })
    return NextResponse.json({url:session.url})
  } catch { return NextResponse.json({error:'Payment confirmation unavailable'},{status:503}) }
}
