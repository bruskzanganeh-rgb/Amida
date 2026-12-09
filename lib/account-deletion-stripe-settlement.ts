import type Stripe from 'stripe'
import { inspectAccountDeletionBilling } from './account-deletion-billing-inventory'
import { cancelTrackedSubscriptionForDeletion } from './account-deletion-stripe'

type Identity = { userId: string; customerId: string; subscriptionId: string | null }
const objectId = (value: string | { id: string } | null) => typeof value === 'string' ? value : value?.id

/** Read-only preflight, also repeated after freezing the account. Only the
 * tracked subscription and its attached schedule may be cancelled automatically.
 * Other obligations must be resolved, never silently waived or charged. */
export async function inspectStripeDeletionReadiness(stripe: Stripe, identity: Identity) {
  const inventory = await inspectAccountDeletionBilling(stripe, identity.userId, identity.customerId)
  for (const item of inventory.outstanding) {
    if (item.kind === 'subscription' && item.id === identity.subscriptionId) continue
    if (item.kind === 'schedule' && identity.subscriptionId) {
      const schedule = await stripe.subscriptionSchedules.retrieve(item.id)
      if (schedule.id !== item.id || objectId(schedule.customer) !== identity.customerId || objectId(schedule.subscription) !== identity.subscriptionId) {
        throw new Error('Unresolved billing schedule requires review')
      }
      continue
    }
    throw new Error('Outstanding billing requires resolution')
  }
  return inventory
}

export async function settleStripeAccountDeletion(stripe: Stripe, identity: Identity, assertLease: () => Promise<void>) {
  await assertLease()
  await inspectStripeDeletionReadiness(stripe, identity)
  await assertLease()
  if (identity.subscriptionId) await cancelTrackedSubscriptionForDeletion(stripe, {
    customerId: identity.customerId, subscriptionId: identity.subscriptionId,
  })
  await assertLease()
  // Re-read every collection; successful cancellation alone is not sufficient.
  const after = await inspectAccountDeletionBilling(stripe, identity.userId, identity.customerId)
  if (!after.clear) throw new Error('Billing settlement could not be confirmed')
  return { settled: true as const }
}
