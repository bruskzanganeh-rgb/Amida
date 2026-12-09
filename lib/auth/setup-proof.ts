import { timingSafeEqual } from 'node:crypto'

/** Short-lived signup proof for email-confirmation flows without a session.
 * Never log either value. A verified session can instead authorize its own ID.
 */
export function validSetupProof(submitted: unknown, stored: unknown, createdAt: string, now = Date.now()): boolean {
  if (typeof submitted !== 'string' || typeof stored !== 'string') return false
  if (submitted.length < 32 || submitted.length > 128 || stored.length > 128) return false
  const created = Date.parse(createdAt)
  if (!Number.isFinite(created) || now < created || now - created > 60 * 60 * 1000) return false
  const left = Buffer.from(submitted)
  const right = Buffer.from(stored)
  return left.length === right.length && timingSafeEqual(left, right)
}
