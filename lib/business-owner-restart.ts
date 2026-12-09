import { paidMaxPeriod } from './stripe-max-invoice'
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { currentSubscriptions } from './stripe-current-subscription'
import { businessRestartPrice } from './stripe-prices'
import { formatBillingPrice } from './billing-prices'

/** Only an unpaid, terminal handover can start a new billing period. */
export async function ownerRestartCheckout(stripe: Stripe, db: SupabaseClient, userId: string, offerId: string, open: boolean) {
  const {data:offer,error} = await db.from('business_owner_offers').select('*').eq('id',offerId).eq('successor_id',userId).maybeSingle()
  if (error) throw error
  if (!offer?.prepared_subscription || !offer.accepted_at || !offer.payment_confirmed_at) return null
  const [members, accounts, original, previous] = await Promise.all([
    db.from('company_members').select('role,user_id').eq('company_id',offer.company_id).in('user_id',[userId,offer.owner_id]).is('removed_at',null),
    db.from('subscriptions').select('user_id,stripe_customer_id,stripe_subscription_id,payment_provider,admin_override').in('user_id',[userId,offer.owner_id]),
    stripe.subscriptions.retrieve(offer.source_subscription),stripe.subscriptions.retrieve(offer.prepared_subscription),
  ])
  if (members.error || accounts.error) throw new Error('Membership lookup failed')
  if (original.status!=='canceled' || previous.status!=='canceled') return null
  const owner=accounts.data.find(s=>s.user_id===offer.owner_id)
  const successor=accounts.data.find(s=>s.user_id===userId)
  if (!members.data.some(m=>m.role==='owner' && m.user_id===offer.owner_id) ||
      !members.data.some(m=>m.role==='member' && m.user_id===userId) ||
      !owner || !successor || successor.admin_override || successor.payment_provider==='apple' ||
      successor.stripe_subscription_id || (owner.stripe_subscription_id && owner.stripe_subscription_id!==original.id) ||
      original.customer!==owner.stripe_customer_id || previous.customer!==successor.stripe_customer_id ||
      previous.customer!==offer.payment_customer_id || previous.customer===original.customer || previous.metadata.offer_id!==offer.id ||
      !previous.ended_at || previous.ended_at*1000<Date.parse(offer.renewal_at)) return null
  const reservations=await db.from('subscription_purchase_attempts').select('prepare_until')
    .in('user_id',[userId,offer.owner_id])
  if (reservations.error) throw reservations.error
  if (reservations.data.some(r=>!r.prepare_until || Date.parse(r.prepare_until)>Date.now())) return null
  const customer=offer.payment_customer_id as string
  for (const id of [owner.stripe_customer_id,customer]) {
    if ((await currentSubscriptions(stripe,id)).length) return null
    for await (const session of stripe.checkout.sessions.list({customer:id,status:'open',limit:100})) {
      if (session.mode==='subscription' && session.metadata?.restart_attempt!==offer.restart_attempt) return null
    }
  }
  for await (const invoice of stripe.invoices.list({customer,subscription:previous.id,limit:100})) {
    if (invoice.amount_paid || invoice.amount_remaining) return null
  }
  for await (const invoice of stripe.invoices.list({customer:owner.stripe_customer_id,subscription:original.id,limit:100})) {
    if (invoice.amount_remaining || (invoice.amount_paid && invoice.period_end*1000>Date.parse(offer.renewal_at))) return null
  }
  const interval=previous.items.data[0]?.price.recurring?.interval
  if (interval!=='month' && interval!=='year') return null
  const item = previous.items.data[0]
  if (previous.items.data.length !== 1 || item.quantity !== 1 || item.price.id !== offer.price_id) return null
  const priceId = businessRestartPrice(item.price.id, interval)
  if (!priceId) throw new Error('Business pricing unavailable')
  const price=await stripe.prices.retrieve(priceId)
  if (!price.active || !price.unit_amount || price.recurring?.interval!==interval || price.recurring.interval_count!==1) return null
  const quote={amount:price.unit_amount,currency:price.currency,interval,priceId}
  if (!open) return quote
  let attempt=offer.restart_attempt as string
  let existing: Stripe.Checkout.Session | undefined
  for await (const session of stripe.checkout.sessions.list({customer,limit:100})) {
    if (session.metadata?.restart_attempt===attempt) {existing=session; break}
  }
  if (existing?.status==='complete') return null
  if (existing?.status==='open' && offer.restart_price===priceId) return {...quote,url:existing.url}
  if (existing?.status==='open') await stripe.checkout.sessions.expire(existing.id)
  if (existing || (offer.restart_price && offer.restart_price!==priceId)) {
    const next=crypto.randomUUID()
    const changed=await db.from('business_owner_offers').update({restart_attempt:next,restart_price:priceId})
      .eq('id',offer.id).eq('restart_attempt',attempt).select('id').maybeSingle()
    if (changed.error || !changed.data) throw new Error('Checkout changed')
    attempt=next
  } else if (!offer.restart_price) {
    const saved=await db.from('business_owner_offers').update({restart_price:priceId}).eq('id',offer.id)
      .eq('restart_attempt',attempt).is('restart_price',null).select('id').maybeSingle()
    if (saved.error || !saved.data) throw new Error('Retry checkout')
  }
  const metadata={purpose:'business_owner_restart',offer_id:offer.id,successor_id:userId,restart_attempt:attempt}
  const checkout=await stripe.checkout.sessions.create({
    mode:'subscription',customer,payment_method_types:['card'],line_items:[{price:priceId,quantity:1}],
    metadata,subscription_data:{metadata},
    custom_text:{submit:{message:`Business starts on the date your payment succeeds. Pay ${formatBillingPrice(quote,'en')} now and every ${interval} using your own payment method.`}},
    success_url:process.env.NEXT_PUBLIC_APP_URL+'/settings?tab=team',cancel_url:process.env.NEXT_PUBLIC_APP_URL+'/settings?tab=team',
  },{idempotencyKey:'business-owner-restart-'+attempt})
  return {...quote,url:checkout.url}
}

export async function finishOwnerRestart(stripe: Stripe,db: SupabaseClient,session: Stripe.Checkout.Session) {
  const m=session.metadata
  if (!m?.offer_id || !m.successor_id || !m.restart_attempt || session.mode!=='subscription' || session.status!=='complete' ||
      session.payment_status!=='paid' || typeof session.subscription!=='string' || typeof session.invoice!=='string') throw new Error('Unconfirmed restart')
  const result=await db.from('business_owner_offers').select('*').eq('id',m.offer_id).maybeSingle()
  if (result.error) throw result.error
  if (!result.data) return
  const offer=result.data
  const [sub,invoice]=await Promise.all([stripe.subscriptions.retrieve(session.subscription),stripe.invoices.retrieve(session.invoice)])
  const item=sub.items.data[0]
  if (offer.restart_attempt!==m.restart_attempt || offer.successor_id!==m.successor_id || offer.payment_customer_id!==session.customer ||
      sub.customer!==session.customer || sub.metadata.restart_attempt!==m.restart_attempt || sub.status!=='active' ||
      invoice.customer!==session.customer || invoice.parent?.subscription_details?.subscription!==sub.id ||
      invoice.status!=='paid' || !invoice.amount_paid || invoice.amount_paid!==session.amount_total ||
      sub.items.data.length!==1 || item.quantity!==1 || item.price.id!==offer.restart_price) throw new Error('Restart payment mismatch')
  const paidMax = await paidMaxPeriod(stripe, invoice)
  const completed = await db.rpc('complete_paid_owner_restart_with_capacity', {
    p_max_price:paidMax?.p_price ?? null, p_max_end:paidMax?.p_end ?? null,
    p_offer:offer.id,p_attempt:offer.restart_attempt,p_previous:offer.prepared_subscription,
    p_contract:sub.id,p_customer:sub.customer,p_price:item.price.id,p_start:new Date(item.current_period_start*1000).toISOString(),
    p_end:new Date(item.current_period_end*1000).toISOString()})
  if (completed.error) throw completed.error
}
