import { createAdminClient } from '@/lib/supabase/admin'

export type PurchaseProvider = 'stripe' | 'apple'

const operations = {
  reserve: 'reserve_subscription_purchase',
  release: 'release_subscription_purchase',
  activate: 'activate_subscription_purchase',
} as const

export async function purchaseReservation(action: 'reserve' | 'release' | 'prepare' | 'activate', userId: string, attempt: string, provider: PurchaseProvider) {
  const admin = createAdminClient()
  if (action !== 'release') {
    const handover = await admin.from('business_owner_offers').select('id')
      .or(`owner_id.eq.${userId},successor_id.eq.${userId}`).not('prepared_subscription','is',null).limit(1)
    if (handover.error) throw new Error('Could not verify the ownership transfer')
    if (handover.data?.length) return false
  }
  const args = { p_user_id:userId, p_attempt_id:attempt, p_provider:provider }
  const { data, error } = action === 'prepare'
    ? await admin.rpc('claim_subscription_purchase', { ...args, p_prepare:true })
    : await admin.rpc(operations[action], args)
  if (error) throw new Error('Could not verify the purchase in progress')
  return data === true
}

export async function refreshStripeCheckout(userId: string, attempt: string) {
  const { data, error } = await createAdminClient().rpc('refresh_stripe_checkout_preparation', {
    p_user_id:userId, p_attempt_id:attempt,
  })
  if (error || data !== true) throw new Error('Stripe checkout preparation expired')
}
