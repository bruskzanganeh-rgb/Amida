import type Stripe from 'stripe'

type Handover = {
  offerId: string
  sourceSubscription: string
  sourceCustomer: string
  successorCustomer: string
  setupIntent: string
  priceId: string
  renewal: number
}

// The replacement initially expires at the handover date. An interrupted
// preparation therefore cannot leave two subscriptions collecting at renewal.
export async function prepareOwnerRenewal(stripe: Stripe, offer: Handover) {
  const [original, setup] = await Promise.all([
    stripe.subscriptions.retrieve(offer.sourceSubscription),
    stripe.setupIntents.retrieve(offer.setupIntent),
  ])
  const item = original.items.data[0]
  if (offer.sourceCustomer === offer.successorCustomer || original.customer !== offer.sourceCustomer ||
      original.status !== 'active' || original.schedule || original.pending_update ||
      original.items.data.length !== 1 || item.price.id !== offer.priceId || item.quantity !== 1 ||
      item.current_period_end !== offer.renewal || setup.status !== 'succeeded' ||
      setup.metadata?.offer_id !== offer.offerId || setup.customer !== offer.successorCustomer ||
      setup.usage !== 'off_session' || typeof setup.payment_method !== 'string') {
    throw new Error('Ownership or payment terms changed')
  }
  let prepared: Stripe.Subscription | undefined
  for await (const sub of stripe.subscriptions.list({customer:offer.successorCustomer,status:'all',limit:100})) {
    if (sub.metadata.offer_id === offer.offerId) {
      if (prepared || sub.trial_end !== offer.renewal || sub.status !== 'trialing' ||
          sub.items.data.length !== 1 || sub.items.data[0].price.id !== offer.priceId ||
          sub.default_payment_method !== setup.payment_method || sub.items.data[0].quantity !== 1 ||
          !sub.cancel_at_period_end) throw new Error('Prepared subscription changed')
      prepared = sub
    } else if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired') {
      throw new Error('The successor already has a subscription')
    }
  }
  if (prepared) return prepared
  return stripe.subscriptions.create({
    customer:offer.successorCustomer, items:[{price:offer.priceId,quantity:1}],
    default_payment_method:setup.payment_method, trial_end:offer.renewal,
    cancel_at_period_end:true, metadata:{offer_id:offer.offerId},
    trial_settings:{end_behavior:{missing_payment_method:'cancel'}},
  },{idempotencyKey:'owner-handover-prepare-'+offer.offerId})
}
