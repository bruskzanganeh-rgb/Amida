import type {SupabaseClient} from '@supabase/supabase-js'
import type {Database} from '@/lib/types/supabase'

/** Read back the exact replacement after a lost write response. Absence or a
 * different receipt is not evidence that the upload is safe to delete. */
export async function confirmReceiptReplacement(
  client: SupabaseClient<Database>,
  expected: {expenseId:string;userId:string;companyId:string;url:string;bytes:number},
): Promise<boolean> {
  try {
    const {data,error}=await client.from('expenses').select('attachment_url,file_size')
      .eq('id',expected.expenseId).eq('user_id',expected.userId).eq('company_id',expected.companyId).maybeSingle()
    return !error && data?.attachment_url===expected.url && data?.file_size===expected.bytes
  } catch {return false}
}
