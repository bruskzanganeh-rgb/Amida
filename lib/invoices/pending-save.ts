import type { Database } from '@/lib/types/supabase'
export type InvoiceSaveAttempt = Database['public']['Functions']['create_invoice_with_lines']['Args']
const key = (userId: string) => `amida:invoice-save:v1:${userId}`
export function readPendingInvoice(storage: Storage, userId: string): InvoiceSaveAttempt | null {
  const raw = storage.getItem(key(userId))
  if (!raw) return null
  const value = JSON.parse(raw) as InvoiceSaveAttempt
  if (!value || typeof value.p_request_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.p_request_id) ||
      !value.p_invoice || typeof value.p_invoice !== 'object' || Array.isArray(value.p_invoice) ||
      !Array.isArray(value.p_lines) || !Array.isArray(value.p_gig_ids)) {
    throw new Error('Pending invoice save is unreadable')
  }
  return value
}
export function writePendingInvoice(storage: Storage, userId: string, value: InvoiceSaveAttempt) {
  storage.setItem(key(userId), JSON.stringify(value))
}
export function clearPendingInvoice(storage: Storage, userId: string) {
  storage.removeItem(key(userId))
}
