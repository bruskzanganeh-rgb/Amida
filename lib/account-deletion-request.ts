import { accountDeletionResult } from './account-deletion'
import { readJsonSafe } from './http'

/** Persist confirmation capability before DELETE. It authorizes no deletion or
 * account access; a lost final response can be checked after auth is gone. */
export async function requestAccountDeletion(userId: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = sessionStorage, appleBillingAcknowledged = false, payerName = '') {
  if (!userId) throw new Error('Account identity unavailable')
  const key = `amida-deletion-receipt:${userId}`
  let token = storage.getItem(key)
  const check = async () => {
    if (!token) return false
    const response = await fetch('/api/account/deletion-receipt', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
    const result = await readJsonSafe<{ completed?: unknown }>(response)
    return response.ok && result?.completed === true
  }
  if (token && await check()) { storage.removeItem(key); return { confirmed: true } }
  // Reissue while signed in; validate identity against the settings page so a
  // stale tab cannot delete a different account after a session switch.
  const prepared = await fetch('/api/account/deletion-receipt', { method: 'POST' })
  const receipt = await readJsonSafe<{ token?: unknown; userId?: unknown }>(prepared)
  if (!prepared.ok || receipt?.userId !== userId || typeof receipt.token !== 'string' || !/^[0-9a-f]{64}$/.test(receipt.token)) throw new Error('Deletion confirmation unavailable')
  token = receipt.token
  storage.setItem(key, token)
  if (storage.getItem(key) !== token) throw new Error('Deletion confirmation could not be retained')
  try {
    const response = await fetch('/api/account', { method: 'DELETE', body: payerName ? JSON.stringify({ payerName }) : undefined, headers: { ...(payerName ? { 'Content-Type': 'application/json' } : {}), 'X-Amida-Account': userId, ...(appleBillingAcknowledged ? { 'X-Amida-Apple-Billing': 'continues-until-cancelled' } : {}) } })
    const result = await accountDeletionResult(response)
    if (result.confirmed) { storage.removeItem(key); return result }
    if (await check()) { storage.removeItem(key); return { confirmed: true } }
    return result
  } catch (error) {
    if (await check().catch(() => false)) { storage.removeItem(key); return { confirmed: true } }
    throw error
  }
}
