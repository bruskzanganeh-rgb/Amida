import type {SupabaseClient} from '@supabase/supabase-js'
import type {Database} from '@/lib/types/supabase'

/** Only the database may authorize removal. Failed removal keeps the journal
 * and reservation; cleanup must not mask the original save outcome. */
export async function cleanupAbandonedDocument(client:SupabaseClient<Database>,userId:string,operationId:string):Promise<boolean> {
 try {
  const args={p_user_id:userId,p_operation_id:operationId}
  const authorized=await client.rpc('begin_abandoned_document_cleanup',args)
  if(authorized.error || typeof authorized.data!=='string' || !authorized.data)return false
  const removed=await client.storage.from('company-documents').remove([authorized.data])
  if(removed.error)return false
  const finished=await client.rpc('finish_abandoned_document_cleanup',args)
  return !finished.error && finished.data===true
 } catch {return false}
}

/** Bounded retry: the database claims at most five operations with a cooldown. */
export async function retryAbandonedDocumentCleanup(client:SupabaseClient<Database>,userId:string) {
 try {
  const {data,error}=await client.rpc('pending_abandoned_document_cleanup',{p_user_id:userId})
  if(error || !Array.isArray(data) || data.length>5 || data.some(id=>typeof id!=='string'))return
  for(const id of data as string[])await cleanupAbandonedDocument(client,userId,id)
 } catch { /* Quota display remains available when cleanup is temporarily down. */ }
}
