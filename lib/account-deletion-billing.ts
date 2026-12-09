import { getStripe } from './stripe'
import { inspectStripeDeletionReadiness, settleStripeAccountDeletion } from './account-deletion-stripe-settlement'
import { inspectAccountDeletionBilling } from './account-deletion-billing-inventory'

export type DeletionBilling = { provider: string; customerId: string | null; subscriptionId: string | null; appleTransactionId: string | null; appleBillingAcknowledged?: boolean }
function stripeIdentity(userId: string, billing: DeletionBilling) {
  if (billing.provider === 'apple' || billing.appleTransactionId) {
    if (billing.provider !== 'apple' || !billing.appleTransactionId || billing.customerId || billing.subscriptionId || billing.appleBillingAcknowledged !== true) {
      throw new Error('Apple billing acknowledgment or identity requires resolution')
    }
    // Account deletion is not Apple cancellation. The informed choice is
    // persisted in the frozen journal and checked before every destructive stage.
    return null
  }
  if (!billing.customerId && !billing.subscriptionId) return null
  if (billing.provider !== 'stripe' || !billing.customerId) throw new Error('Billing identity requires resolution')
  return { userId, customerId: billing.customerId, subscriptionId: billing.subscriptionId }
}
export async function inspectDeletionBilling(userId: string, billing: DeletionBilling) {
  const identity = stripeIdentity(userId, billing)
  if (identity) await inspectStripeDeletionReadiness(getStripe(), identity)
}
export async function settleDeletionBilling(userId: string, billing: DeletionBilling, assertLease: () => Promise<void>) {
  const identity = stripeIdentity(userId, billing)
  if (identity) await settleStripeAccountDeletion(getStripe(), identity, assertLease)
  else await assertLease()
}
export async function verifyDeletionBillingSettled(userId: string, billing: DeletionBilling) {
  const identity = stripeIdentity(userId, billing)
  if (identity && !(await inspectAccountDeletionBilling(getStripe(), userId, identity.customerId)).clear) throw new Error('Billing is not settled')
}
