import type {SupabaseClient} from '@supabase/supabase-js'
import type {Database} from '@/lib/types/supabase'
import {retireReceiptFile} from './retire-receipt-file'

/** A bounded opportunistic retry after a receipt change. The database supplies
 * only this active company's pending references, with a five-minute backoff.
 * Cleanup failures must never undo or misreport the successful receipt edit. */
export async function retryReceiptCleanup(client:SupabaseClient<Database>,userId:string,projectUrl:string,excludeUrl:string|null=null) {
 try {
  const {data,error}=await client.rpc('pending_receipt_retirements',{p_user_id:userId,p_exclude_url:excludeUrl})
  if(error || !Array.isArray(data) || data.length>5 || data.some(url=>typeof url!=='string')) return {checked:0,pending:true}
  let pending=false
  for(const url of data as string[]) {
   if(await retireReceiptFile(client,url,projectUrl)==='pending') pending=true
  }
  return {checked:data.length,pending}
 } catch { return {checked:0,pending:true} }
}
