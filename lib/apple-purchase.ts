import { createClient } from '@/lib/supabase/client'

/** StoreKit's native bridge distinguishes cancellation from approval that may arrive later. */
export function applePurchaseOutcome(error: unknown) {
  const message = error && typeof error === 'object' && 'message' in error ? error.message : null
  if (message === 'User cancelled') return 'cancelled'
  if (message === 'Transaction pending') return 'pending'
  return 'error'
}

/** Bind the StoreKit purchase to the authenticated account, then require server confirmation. */
export async function purchaseApplePlan(productId: string) {
  const { data: { user }, error } = await createClient().auth.getUser()
  if (error || !user) throw new Error('Sign in before purchasing')
  // The marker is shared across tabs. Only the holder can recover a checkout
  // that stopped before StoreKit was called, including after an app restart.
  if (navigator.locks) {
    return navigator.locks.request('amida-apple-checkout-' + user.id, {ifAvailable:true}, lock => {
      if (!lock) throw new Error('A purchase is already open on this device.')
      return startApplePurchase(productId,user.id,true)
    })
  }
  return startApplePurchase(productId,user.id,false)
}

async function startApplePurchase(productId: string, userId: string, canRecoverUnopened: boolean) {
  const { NativePurchases } = await import('@capgo/native-purchases')
  const cleanupKey = 'amida-apple-finished-' + userId
  const finished = localStorage.getItem(cleanupKey)
  if (finished) await finishAppleAttempt(userId, finished)
  const unopenedKey = 'amida-apple-unopened-' + userId
  const unopened = canRecoverUnopened && localStorage.getItem(unopenedKey)
  if (unopened) {
    await finishAppleAttempt(userId, unopened)
    localStorage.removeItem(unopenedKey)
  }
  const attempt = crypto.randomUUID()
  const headers = { 'X-Purchase-Attempt': attempt }
  const check = await fetch('/api/iap/purchase-check', { method: 'POST', headers:{...headers,'X-Purchase-Phase':'prepare'}, cache: 'no-store' })
  const decision = await check.json().catch(() => null)
  if (!check.ok || decision?.allowed !== true || decision.userId !== userId) {
    throw new Error(decision?.error || 'Your current subscription could not be verified. Please try again.')
  }
  try {
    if (canRecoverUnopened) localStorage.setItem(unopenedKey, attempt)
    localStorage.setItem('amida-apple-purchase-' + userId, attempt)
  } catch {
    await fetch('/api/iap/purchase-check', { method:'DELETE', headers })
    throw new Error('Could not save your purchase status. Please try again.')
  }
  // Opening the sheet requires a fresh, exclusive reservation. A lost
  // preparation can expire safely because StoreKit has not been called yet.
  try {
    const response = await fetch('/api/iap/purchase-check', {
      method:'POST', headers:{...headers,'X-Purchase-Phase':'activate'}, cache:'no-store',
    })
    const active = await response.json().catch(() => null)
    if (!response.ok || active?.allowed !== true || active.userId !== userId) {
      throw new Error(active?.error || 'The purchase check expired. Please try again.')
    }
  } catch (error) {
    await finishAppleAttempt(userId, attempt)
    throw error
  }
  try {
    if (canRecoverUnopened) localStorage.removeItem(unopenedKey)
    const { transactionId } = await NativePurchases.purchaseProduct({
      productIdentifier: productId,
      appAccountToken: userId,
    })
    if (!await confirmApplePurchase(transactionId, productId)) throw new Error('Purchase is not currently active. Contact support before buying again.')
  } catch (error) {
    // An approval may arrive later. Only Apple's definite cancellation ends this attempt.
    if (applePurchaseOutcome(error) === 'cancelled') await finishAppleAttempt(userId, attempt)
    throw error
  }
  await finishAppleAttempt(userId, attempt)
}

async function finishAppleAttempt(userId: string, attempt: string) {
  const cleanupKey = 'amida-apple-finished-' + userId
  localStorage.setItem(cleanupKey, attempt)
  const response = await fetch('/api/iap/purchase-check', {method:'DELETE', headers:{'X-Purchase-Attempt':attempt}})
  if (!response.ok) throw new Error('Could not finish the purchase check. Restore purchases before trying again.')
  if (localStorage.getItem(cleanupKey) === attempt) localStorage.removeItem(cleanupKey)
  const key = 'amida-apple-purchase-' + userId
  if (localStorage.getItem(key) === attempt) localStorage.removeItem(key)

}

async function confirmApplePurchase(transactionId: string, productId: string, allowUnlinkedLegacy = false) {
  const response = await fetch('/api/iap/validate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transactionId, productId }),
  })
  const result = await response.json().catch(() => null)
  // Only an explicit, definitive ownership mismatch may skip a candidate.
  // Network, signature, database and stale-state errors must stop recovery.
  if (response.status === 409 && result?.code === 'apple_subscription_not_active') return false
  if (allowUnlinkedLegacy && response.status === 409 && result?.code === 'legacy_purchase_not_linked') return false
  if (!response.ok || result?.success !== true) throw new Error('Purchase could not be verified. Restore purchases or contact support before buying again.')
  return true
}

/** StoreKit synchronization alone does not update the Amida subscription. */
export async function restoreApplePlan() {
  const { data: { user }, error } = await createClient().auth.getUser()
  if (error || !user) throw new Error('Sign in before restoring purchases')
  const { NativePurchases } = await import('@capgo/native-purchases')
  await NativePurchases.restorePurchases()
  // Filtering by appAccountToken would hide historical purchases without a token.
  const { purchases } = await NativePurchases.getPurchases()
  const products = new Set(['amida_pro_monthly', 'amida_pro_yearly', 'amida_team_monthly', 'amida_team_yearly'])
  // An expired paid period can still be in verified Apple billing grace.
  // The server decides current entitlement; local dates never grant access.
  const candidates = purchases.filter(purchase =>
    (purchase.appAccountToken == null || purchase.appAccountToken.toLowerCase() === user.id.toLowerCase()) &&
    products.has(purchase.productIdentifier) && !purchase.revocationDate &&
    Number.isFinite(Date.parse(purchase.purchaseDate)),
  ).sort((a, b) => Date.parse(b.purchaseDate) - Date.parse(a.purchaseDate))
  if (!candidates.length) throw new Error('No active purchase linked to this account. Contact support for an older purchase.')
  // The server independently verifies Apple's signature, ownership and entitlement.
  for (const purchase of candidates) {
    if (await confirmApplePurchase(purchase.transactionId, purchase.productIdentifier, purchase.appAccountToken == null)) {
      const attempt = localStorage.getItem('amida-apple-purchase-' + user.id)
      if (attempt) await finishAppleAttempt(user.id, attempt)
      return
    }
  }
  throw new Error('No active purchase linked to this account. Contact support for an older purchase.')
}
