import type {SupabaseClient} from '@supabase/supabase-js'
import type {Database} from '@/lib/types/supabase'
import {deletionFile} from '@/lib/account-deletion-files'

/** The database retains the old reference atomically with replacement.
 * Unknown references or failed cleanup must not turn a saved replacement into
 * a failed save. Shared files stay intact. The journal remains for reconciliation. */
export async function retireReceiptFile(client:SupabaseClient<Database>, oldUrl:string|null, projectUrl:string):Promise<'removed'|'retained'|'pending'> {
 if (!oldUrl) return 'retained'
 try {
  const old=deletionFile({bucket:'expenses',value:oldUrl},projectUrl)
  if (!old) return 'retained'
  const {data,error}=await client.rpc('begin_receipt_file_retirement',{p_path:old.path})
  if (error || typeof data!=='boolean') return 'pending'
  if (!data) return 'retained'
  const removed=await client.storage.from('expenses').remove([old.path])
  if (removed.error) return 'pending'
  const finished=await client.rpc('finish_receipt_file_retirement',{p_path:old.path})
  return finished.error || finished.data!==true?'pending':'removed'
 } catch { return 'pending' }
}
