import { paidMaxPeriod } from './stripe-max-invoice'
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { prepareOwnerRenewal } from './stripe-owner-renewal'

export async function finishOwnerPayment(stripe: Stripe, db: SupabaseClient, offerId: string, intentId: string) {
  const {data:offer,error} = await db.from('business_owner_offers').select('*').eq('id',offerId).maybeSingle()
  if (error) throw error
  if (!offer || offer.setup_intent_id !== intentId) return
  const owner = await db.from('subscriptions').select('stripe_customer_id').eq('user_id',offer.owner_id).single()
  if (owner.error || !owner.data?.stripe_customer_id) throw new Error('Original billing account unavailable')
  const renewal = Date.parse(offer.renewal_at)/1000
  let contract: string = offer.prepared_subscription
  if (!contract) {
    const prepared = await prepareOwnerRenewal(stripe,{
      offerId, sourceSubscription:offer.source_subscription, sourceCustomer:owner.data.stripe_customer_id,
      successorCustomer:offer.payment_customer_id,setupIntent:intentId,priceId:offer.price_id,renewal,
    })
    contract = prepared.id
    const claim = await db.rpc('commit_business_handover',{
      p_offer:offerId,p_contract:contract,p_confirmed_intent:intentId,p_finish:false,
    })
    if (claim.error) throw claim.error
    if (!claim.data) return // Withdrawn. The prepared contract expires without charging.
  }
  const [original, replacement] = await Promise.all([
    stripe.subscriptions.retrieve(offer.source_subscription),stripe.subscriptions.retrieve(contract),
  ])
  if (original.customer !== owner.data.stripe_customer_id || replacement.customer !== offer.payment_customer_id ||
      replacement.metadata.offer_id !== offerId || replacement.default_payment_method !== offer.payment_method_id ||
      replacement.trial_end !== renewal ||
      replacement.items.data.length !== 1 || replacement.items.data[0].price.id !== offer.price_id ||
      replacement.items.data[0].quantity !== 1) throw new Error('Review current handover billing')
  // The provider may have collected the renewal while our final database write was offline.
  if (original.status === 'canceled' && replacement.status === 'active' && !replacement.cancel_at_period_end) {
    const item = replacement.items.data[0]
    const latest = replacement.latest_invoice
    if (!latest || item.current_period_start < renewal || replacement.pending_update || replacement.schedule)
      throw new Error('Review renewed handover terms')
    const invoice = await stripe.invoices.retrieve(typeof latest === 'string' ? latest : latest.id)
    if (invoice.status !== 'paid' || invoice.customer !== offer.payment_customer_id ||
        invoice.parent?.subscription_details?.subscription !== contract)
      throw new Error('Successor renewal payment unconfirmed')
    const paidMax = await paidMaxPeriod(stripe, invoice)
    const completed = await db.rpc('complete_renewed_business_handover_with_capacity', {
      p_max_price:paidMax?.p_price ?? null, p_max_end:paidMax?.p_end ?? null,
      p_offer:offerId,p_contract:contract,p_confirmed_intent:intentId,
      p_start:new Date(item.current_period_start*1000).toISOString(),
      p_end:new Date(item.current_period_end*1000).toISOString(),
    })
    if (completed.error) throw completed.error
    return
  }
  if (replacement.status !== 'trialing') throw new Error('Review current handover billing')
  if (original.status !== 'canceled') {
    if (original.status !== 'active' || original.schedule || original.pending_update ||
        original.items.data.length !== 1 || original.items.data[0].price.id !== offer.price_id ||
        original.items.data[0].current_period_end !== renewal || original.items.data[0].quantity !== 1)
      throw new Error('Original renewal changed')
    const canceled = await stripe.subscriptions.cancel(original.id,{invoice_now:false,prorate:false})
    if (canceled.status !== 'canceled') throw new Error('Previous billing still active')
  }
  if (replacement.cancel_at_period_end) {
    const next = await stripe.subscriptions.update(contract,{cancel_at_period_end:false},{
      idempotencyKey:'owner-handover-renew-'+offerId,
    })
    if (next.cancel_at_period_end || next.trial_end !== renewal) throw new Error('New renewal unconfirmed')
  }
  const result = await db.rpc('commit_business_handover',{
    p_offer:offerId,p_contract:contract,p_confirmed_intent:intentId,p_finish:true,
  })
  if (result.error) throw result.error
}
