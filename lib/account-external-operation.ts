import { cleanupAbandonedDocument } from '@/lib/documents/cleanup-abandoned-document'
import { cleanupAbandonedReceipt } from '@/lib/expenses/cleanup-abandoned-receipt'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/supabase'

/** A confirmed outcome means the caller has reconciled any external effect,
 * including failed actions. Unknown outcomes stay visible and block deletion.
 * Never release an operation solely because a timeout or finally block ran. */
export async function runAccountExternalOperation<T>(
  client: SupabaseClient<Database>, userId: string, kind: 'storage' | 'billing' | 'mail',
  action: (context: { confirmDocumentUpload: () => Promise<void>; confirmReceiptUpload: () => Promise<void>; reserveStorage: (bytes: number, limit: number) => Promise<boolean>; recordFile: (companyId: string, bucket: string, path: string) => Promise<void> }) => Promise<{ value: T; confirmed: boolean }>,
): Promise<T> {
  const started = await client.rpc('begin_account_external_operation', { p_user_id: userId, p_kind: kind })
  if (started.error || typeof started.data !== 'string' || !started.data) throw new Error('External action could not be authorized')
  const id = started.data
  let outcome: { value: T; confirmed: boolean }
  try { outcome = await action({ confirmDocumentUpload: async () => {
    const confirmed=await client.rpc('confirm_external_document_upload',{p_user_id:userId,p_operation_id:id})
    if(confirmed.error || confirmed.data!==true)throw new Error('Uploaded document could not be verified')
  }, confirmReceiptUpload: async () => {
    const confirmed=await client.rpc('confirm_external_receipt_upload',{p_user_id:userId,p_operation_id:id})
    if(confirmed.error || confirmed.data!==true)throw new Error('Uploaded receipt could not be verified')
  }, reserveStorage: async (bytes, limit) => {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || (limit !== Infinity && (!Number.isSafeInteger(limit) || limit < 0))) throw new Error('Invalid storage reservation')
    const reserved = await client.rpc('reserve_operation_storage', {p_user_id:userId,p_operation_id:id,p_bytes:bytes,p_limit:limit === Infinity ? 0 : limit})
    if (reserved.error || typeof reserved.data !== 'boolean') throw new Error('Storage capacity could not be reserved')
    return reserved.data
  }, recordFile: async (companyId, bucket, path) => {
    const recorded = await client.rpc('record_account_external_file', {p_user_id: userId, p_operation_id: id, p_company_id: companyId, p_bucket: bucket, p_path: path})
    if (recorded.error || recorded.data !== true) throw new Error('Upload reference could not be recorded')
  } }) } catch (error) {
    try { await client.rpc('finish_account_external_operation', { p_user_id: userId, p_operation_id: id, p_confirmed: false }) } catch { /* Active also blocks deletion. */ }
    if(kind==='storage'){await cleanupAbandonedReceipt(client,userId,id);await cleanupAbandonedDocument(client,userId,id)}
    throw error
  }
  const finished = await client.rpc('finish_account_external_operation', { p_user_id: userId, p_operation_id: id, p_confirmed: outcome.confirmed })
  if (finished.error || finished.data !== true) throw new Error('External action outcome could not be recorded')
  if(kind==='storage' && !outcome.confirmed){await cleanupAbandonedReceipt(client,userId,id);await cleanupAbandonedDocument(client,userId,id)}
  return outcome.value
}
