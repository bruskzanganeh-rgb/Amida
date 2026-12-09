import type Stripe from 'stripe'

export class ExistingCheckoutSubscriptionError extends Error {}

export async function createOrReuseCheckout(
  stripe: Stripe,
  params: Stripe.Checkout.SessionCreateParams & { customer: string },
  userId: string,
  beforeWrite?: () => Promise<void>,
) {
  // Use Stripe's last checkout as a stable attempt boundary. Concurrent calls
  // share an idempotency key even if they request different prices.
  const recent = await stripe.checkout.sessions.list({ customer: params.customer, limit: 1 })
  const previous = recent.data[0]
  const open: Stripe.Checkout.Session[] = []
  let after: string | undefined
  do {
    const page = await stripe.checkout.sessions.list({ customer: params.customer, status: 'open', limit: 100, ...(after ? { starting_after: after } : {}) })
    open.push(...page.data.filter(session => session.status === 'open'))
    after = page.has_more ? page.data.at(-1)?.id : undefined
  } while (after)
  let reusable: Stripe.Checkout.Session | undefined
  for (const session of open) {
    const lines = await stripe.checkout.sessions.listLineItems(session.id, { limit: 2 })
    const samePrice = lines.data.length === 1 && lines.data[0].price?.id === params.line_items?.[0]?.price
    const trialDays = params.subscription_data?.trial_period_days ?? 0
    const sameTerms = (session.metadata?.trial_days ?? '0') === String(trialDays)
    if (!reusable && samePrice && sameTerms && session.url) reusable = session
    else {
      await beforeWrite?.()
      await stripe.checkout.sessions.expire(session.id)
    }
  }
  if (reusable) return reusable
  if (previous?.status === 'complete' && previous.subscription) {
    const id = typeof previous.subscription === 'string' ? previous.subscription : previous.subscription.id
    const subscription = await stripe.subscriptions.retrieve(id)
    if (['active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused'].includes(subscription.status)) {
      throw new ExistingCheckoutSubscriptionError('An existing subscription must be managed before starting another checkout')
    }
  }
  await beforeWrite?.()
  return stripe.checkout.sessions.create(params, {
    idempotencyKey: `amida-checkout-${userId}-${params.customer}-${previous?.id || 'first'}`,
  })
}
