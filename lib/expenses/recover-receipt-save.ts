import type { SupabaseClient } from '@supabase/supabase-js'

/** Never delete a receipt on an ambiguous transport failure: the insert may have committed. */
export async function recoverReceiptSave(
  client: SupabaseClient,
  identity: { expenseId: string; userId: string; companyId: string },
  uploadedPath: string | null,
  insertError: { code?: string } | null,
  uploadedUrl: string | null = null,
) {
  const {data: expense, error: lookupError} = await Promise.resolve(client.from('expenses').select('*')
    .eq('id', identity.expenseId).eq('user_id', identity.userId).eq('company_id', identity.companyId).maybeSingle())
    .catch(() => ({data: null, error: {message: 'Recovery unavailable'}}))
  if (lookupError) return { expense: null, cleanup: 'uncertain' as const }
  if (expense) {
    // A competing insert won. Only remove this request's separate upload, never
    // the receipt referenced by the committed expense or an ambiguous write.
    if (insertError?.code === '23505' && uploadedPath && uploadedUrl
      && typeof expense.attachment_url === 'string' && expense.attachment_url
      && expense.attachment_url !== uploadedUrl) {
      const {error} = await client.storage.from('expenses').remove([uploadedPath])
        .catch(() => ({error: {message: 'Cleanup unavailable'}}))
      return { expense, cleanup: error ? 'failed' as const : 'removed' as const }
    }
    return { expense, cleanup: 'retained' as const }
  }
  // These SQL errors reject the statement; absence after a network error does not prove rollback.
  const rejected = ['23502', '23503', '23514', '22P02', '22003', '42501'].includes(insertError?.code || '')
  if (!rejected) return { expense: null, cleanup: 'uncertain' as const }
  if (uploadedPath) {
    const {error} = await client.storage.from('expenses').remove([uploadedPath])
      .catch(() => ({error: {message: 'Cleanup unavailable'}}))
    if (error) return { expense: null, cleanup: 'failed' as const }
  }
  return { expense: null, cleanup: 'removed' as const }
}
