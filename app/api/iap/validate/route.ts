import { appleEntitlement } from '@/lib/apple-entitlement'
import type { Json } from '@/lib/types/supabase'
import { verifiedAppleTransaction, verifiedAppleSubscription } from '@/lib/apple-iap-verification'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

// Map Apple product IDs to Amida plan names
const PRODUCT_TO_PLAN: Record<string, 'pro' | 'team'> = {
  amida_pro_monthly: 'pro',
  amida_pro_yearly: 'pro',
  amida_team_monthly: 'team',
  amida_team_yearly: 'team',
}

/**
 * POST /api/iap/validate
 *
 * Validates an Apple In-App Purchase transaction and updates the user's subscription.
 * Called from the iOS app after a successful StoreKit purchase.
 *
 * Body: { transactionId: string, productId: string }
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { transactionId, productId } = await request.json()

    if (typeof transactionId !== 'string' || !/^\d{1,40}$/.test(transactionId) || typeof productId !== 'string') {
      return NextResponse.json({ error: 'Missing transactionId or productId' }, { status: 400 })
    }

    let plan = PRODUCT_TO_PLAN[productId]
    if (!plan) {
      return NextResponse.json({ error: 'Unknown product ID' }, { status: 400 })
    }

    // Validate the transaction with Apple's App Store Server API v2
    let txnInfo = await verifiedAppleTransaction(transactionId)
    if (txnInfo.transactionId !== transactionId || txnInfo.productId !== productId ||
      (txnInfo.appAccountToken != null && txnInfo.appAccountToken.toLowerCase() !== user.id.toLowerCase()) ||
      !txnInfo.originalTransactionId || !txnInfo.signedDate || !txnInfo.purchaseDate || txnInfo.revocationDate != null ||
      !txnInfo.expiresDate || !Number.isFinite(txnInfo.expiresDate)) {
      return NextResponse.json({ error: 'Invalid transaction' }, { status: 400 })
    }

    const current = await verifiedAppleSubscription(txnInfo.originalTransactionId)
    const latest = current.transaction
    if ((latest.appAccountToken != null && latest.appAccountToken.toLowerCase() !== user.id.toLowerCase()) ||
      latest.originalTransactionId !== txnInfo.originalTransactionId) {
      return NextResponse.json({ error: 'Invalid current transaction' }, { status: 409 })
    }
    let entitlement
    try { entitlement = appleEntitlement(current) } catch {
      return NextResponse.json({ error: 'Apple subscription is not currently active', code: 'apple_subscription_not_active' }, { status: 409 })
    }
    if (entitlement.status !== 'active' || !entitlement.accessUntil) {
      return NextResponse.json({ error: 'Apple subscription is not currently active', code: 'apple_subscription_not_active' }, { status: 409 })
    }
    txnInfo = latest
    plan = entitlement.plan as 'pro' | 'team'

    // Update subscription using admin client (bypasses RLS for server-side updates)
    const admin = createAdminClient()

    const update: Record<string, unknown> = {
      plan,
      status: 'active',
      apple_product_id: latest.productId,
      current_period_start: new Date(latest.purchaseDate!).toISOString(),
    }
    if (current.renewal?.autoRenewStatus === 0 || current.renewal?.autoRenewStatus === 1) {
      update.cancel_at_period_end = current.renewal.autoRenewStatus === 0
      const nextPlan = current.renewal.autoRenewProductId && PRODUCT_TO_PLAN[current.renewal.autoRenewProductId]
      if (nextPlan) update.pending_plan = nextPlan === plan ? null : nextPlan
    }

    // A verified grace deadline is the access end, even after the paid period expires.
    update.current_period_end = new Date(entitlement.accessUntil).toISOString()

    const legacy = txnInfo.appAccountToken == null
    const { data: saved, error } = await admin.rpc(legacy ? 'restore_verified_apple_subscription' : 'apply_verified_apple_subscription', {
      p_user_id: user.id, p_original_id: txnInfo.originalTransactionId!,
      p_signed_at: txnInfo.signedDate!, p_patch: update as Json,
    })
    if (legacy && error?.code === 'P0002') {
      return NextResponse.json({ error: 'This older purchase is not linked to this Amida account. Contact support.', code: 'legacy_purchase_not_linked' }, { status: 409 })
    }
    if (error || !saved) throw new Error('Apple subscription could not be saved')

    if (typeof saved !== 'object' || Array.isArray(saved) || saved.applied !== true) {
      return NextResponse.json({ error: 'A newer subscription update already exists. Refresh your plan.', code: 'newer_subscription_state' }, { status: 409 })
    }
    return NextResponse.json({ success: true, plan })
  } catch {
    console.error('IAP validation failed')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
