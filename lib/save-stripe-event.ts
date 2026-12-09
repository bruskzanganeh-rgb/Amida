import type { SupabaseClient } from '@supabase/supabase-js'

export async function saveStripeEvent(
  client: SupabaseClient,
  identity: { userId: string; customerId?: string; subscriptionId?: string; expectedUpdatedAt?: string },
  changes: Record<string, unknown>,
  eventCreated: number,
) {
  if (!Number.isSafeInteger(eventCreated) || eventCreated <= 0) throw new Error('Invalid Stripe event timestamp')
  let write = client.from('subscriptions').update({ ...changes, stripe_event_created: eventCreated }).eq('user_id', identity.userId)
  if (identity.customerId) write = write.eq('stripe_customer_id', identity.customerId)
  if (identity.expectedUpdatedAt) write = write.eq('updated_at', identity.expectedUpdatedAt)
  if (identity.subscriptionId) write = write.eq('stripe_subscription_id', identity.subscriptionId)
  const { data, error } = await write.lte('stripe_event_created', eventCreated).select('id').maybeSingle()
  if (error) throw error
  if (data) return
  // Distinguish an intentionally ignored old event from an unconfirmed write.
  const current = await client.from('subscriptions').select('stripe_event_created').eq('user_id', identity.userId).maybeSingle()
  if (current.error) throw current.error
  if (current.data?.stripe_event_created > eventCreated) return
  throw new Error('No matching subscription updated')
}
