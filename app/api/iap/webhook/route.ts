import { appleEntitlement, APPLE_PRODUCT_PLANS } from '@/lib/apple-entitlement'
import type { Json } from '@/lib/types/supabase'
import { appleVerifier, verifiedAppleSubscription } from '@/lib/apple-iap-verification'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Apple App Store Server Notifications V2
 *
 * Apple sends signed JWS notifications for subscription lifecycle events.
 * Configure this URL in App Store Connect:
 *   https://amida.babalisk.com/api/iap/webhook
 *
 * Reference: https://developer.apple.com/documentation/appstoreservernotifications
 */

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { signedPayload } = body

    if (typeof signedPayload !== 'string' || !signedPayload || signedPayload.length > 100000) {
      return NextResponse.json({ error: 'Missing signedPayload' }, { status: 400 })
    }

    // Authenticate the notification before reading any account or entitlement data.
    const verifier = appleVerifier()
    const notification = await verifier.verifyAndDecodeNotification(signedPayload)
    if (!notification) {
      return NextResponse.json({ error: 'Invalid JWS' }, { status: 400 })
    }

    const notificationType = notification.notificationType as string
    const data = notification.data as Record<string, unknown> | undefined

    // The transaction info is also a signed JWS
    const transactionInfo =
      typeof data?.signedTransactionInfo === 'string' ? await verifier.verifyAndDecodeTransaction(data.signedTransactionInfo) : null
    const renewalInfo = typeof data?.signedRenewalInfo === 'string' ? await verifier.verifyAndDecodeRenewalInfo(data.signedRenewalInfo) : null

    if (!transactionInfo) {
      console.error('Apple webhook: no transaction info in notification', notificationType)
      return NextResponse.json({ received: true })
    }

    const appAccountToken = transactionInfo.appAccountToken as string | undefined
    const originalTransactionId = transactionInfo.originalTransactionId as string

    // appAccountToken is set to user_id during purchase (if configured)
    // Fall back to looking up by apple_transaction_id
    const admin = createAdminClient()
    let userId: string | null = appAccountToken || null

    if (!userId) {
      // Look up user by their Apple transaction ID
      const { data: sub, error: lookupError } = await admin
        .from('subscriptions')
        .select('user_id')
        .eq('apple_transaction_id', originalTransactionId)
        .maybeSingle()

      if (lookupError) throw lookupError
      userId = sub?.user_id || null
    }

    if (!userId) {
      console.error('Apple webhook: cannot find user for transaction', originalTransactionId)
      return NextResponse.json({ received: true })
    }

    // A verified Apple subscription may continue after the customer deletes
    // their Amida account. Acknowledge absent accounts without recreating them.
    const account = await admin.auth.admin.getUserById(userId)
    if (account.error?.code === 'user_not_found' && !account.data.user) {
      return NextResponse.json({ received: true })
    }
    if (account.error || !account.data.user) throw new Error('Apple account lookup failed')

    if (!originalTransactionId || !notification.signedDate) throw new Error('Missing Apple event identity')
    if (renewalInfo && renewalInfo.originalTransactionId !== originalTransactionId) throw new Error('Apple renewal identity mismatch')
    const lifecycle = new Set(['SUBSCRIBED','DID_RENEW','EXPIRED','DID_FAIL_TO_RENEW',
      'GRACE_PERIOD_EXPIRED','DID_CHANGE_RENEWAL_STATUS','DID_CHANGE_RENEWAL_PREF',
      'REFUND','REVOKE','REFUND_REVERSED','RENEWAL_EXTENDED'])
    if (!lifecycle.has(notificationType)) return NextResponse.json({ received: true })

    // Event delivery order does not establish entitlement. Reconcile a verified
    // current snapshot for every lifecycle event, including billing recovery.
    const current = await verifiedAppleSubscription(originalTransactionId)
    const latest = current.transaction
    if (latest.originalTransactionId !== originalTransactionId ||
      (latest.appAccountToken != null && latest.appAccountToken.toLowerCase() !== userId.toLowerCase())) {
      throw new Error('Current Apple account identity mismatch')
    }
    const entitlement = appleEntitlement(current)
    const patch: Record<string, unknown> = {
      plan: entitlement.plan, status: entitlement.status, apple_product_id: latest.productId,
      current_period_start: new Date(latest.purchaseDate!).toISOString(),
      current_period_end: entitlement.accessUntil ? new Date(entitlement.accessUntil).toISOString() : null,
    }
    if (entitlement.status === 'canceled') {
      patch.cancel_at_period_end = false
      patch.pending_plan = null
    } else {
      if (current.renewal?.autoRenewStatus === 0 || current.renewal?.autoRenewStatus === 1) {
        patch.cancel_at_period_end = current.renewal.autoRenewStatus === 0
      }
      if (current.renewal?.autoRenewProductId) {
        const next = APPLE_PRODUCT_PLANS[current.renewal.autoRenewProductId]
        if (!next) throw new Error('Unknown Apple renewal product')
        patch.pending_plan = next === entitlement.plan ? null : next
      }
    }
    const { error } = await admin.rpc('apply_verified_apple_subscription', {
      p_user_id: userId, p_original_id: originalTransactionId,
      p_signed_at: Math.max(notification.signedDate, latest.signedDate!, current.renewal?.signedDate || 0),
      p_patch: patch as Json,
    })
    if (error) throw new Error('Apple subscription could not be saved')

    return NextResponse.json({ received: true })
  } catch {
    console.error('Apple webhook verification or persistence failed')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

