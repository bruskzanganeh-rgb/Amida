type BillingRecord = {
  status: string
  payment_provider: string | null
  stripe_subscription_id: string | null
}

// A stopped renewal still belongs to its provider for the remaining paid period.
// Past-due plans may resume billing even while access is restricted.
export function currentBillingProvider(row: BillingRecord | null) {
  if (!row || row.status === 'canceled' || row.status === 'incomplete_expired') return null
  if (row.payment_provider === 'apple') return 'apple'
  return row.stripe_subscription_id ? 'stripe' : null
}
