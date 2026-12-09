import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/supabase'
import { buildDeletionFileManifest } from './account-deletion-files'

const reference = z.object({ bucket: z.enum(['expenses', 'gig-attachments', 'company-documents']), value: z.string().nullable() }).strict()
const inventory = z.object({ candidates: z.array(reference), retained: z.array(reference) }).strict()

/** Includes business records and durable upload references. Requires a frozen,
 * authorized account; pre-journal orphan uploads still need separate handling. */
export async function collectAccountDeletionFiles(client: SupabaseClient<Database>, userId: string, token: string, projectUrl: string) {
  const { data, error } = await client.rpc('account_deletion_file_references', { p_user_id: userId, p_token: token })
  if (error) throw new Error('Account file inventory could not be confirmed', { cause: error })
  const parsed = inventory.safeParse(data)
  if (!parsed.success) throw new Error('Account file inventory is incomplete')
  return buildDeletionFileManifest(parsed.data.candidates, parsed.data.retained, projectUrl)
}
