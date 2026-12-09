import type { JWSTransactionDecodedPayload, JWSRenewalInfoDecodedPayload } from '@apple/app-store-server-library'

export const APPLE_PRODUCT_PLANS: Record<string, 'pro' | 'team'> = {
  amida_pro_monthly: 'pro', amida_pro_yearly: 'pro',
  amida_team_monthly: 'team', amida_team_yearly: 'team',
}

/** Interpret authenticated Apple state. Never infer grace from billing retry alone. */
export function appleEntitlement(current: {
  status: number
  transaction: JWSTransactionDecodedPayload
  renewal: JWSRenewalInfoDecodedPayload | null
}, now = Date.now()) {
  const { transaction: tx, renewal, status } = current
  const plan = tx.productId && APPLE_PRODUCT_PLANS[tx.productId]
  if (!plan || !tx.originalTransactionId || !tx.signedDate || !tx.purchaseDate) {
    throw new Error('Incomplete Apple entitlement identity')
  }
  if (renewal && renewal.originalTransactionId !== tx.originalTransactionId) {
    throw new Error('Apple renewal identity mismatch')
  }
  if (status === 2 || status === 5) return { plan: 'free' as const, status: 'canceled', accessUntil: null }
  if (status === 3) return { plan, status: 'past_due', accessUntil: null }
  if (status !== 1 && status !== 4) throw new Error('Unknown Apple entitlement status')
  const end = status === 4 ? renewal?.gracePeriodExpiresDate : tx.expiresDate
  if (tx.revocationDate != null || !end || !Number.isFinite(end) || end <= now) {
    throw new Error('Apple entitlement has no valid access period')
  }
  return { plan, status: 'active', accessUntil: end }
}
