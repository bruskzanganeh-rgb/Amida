import { createAdminClient } from '@/lib/supabase/admin'
import type { Database } from '@/lib/types/supabase'

type Update = Database['public']['Tables']['subscriptions']['Update']

// Call only with the authenticated caller's ID after validating the billing action.
export async function saveSubscription(userId: string, changes: Update, expectedUpdatedAt?: string) {
  let write = createAdminClient().from('subscriptions').update(changes).eq('user_id', userId)
  if (expectedUpdatedAt !== undefined) write = write.eq('updated_at', expectedUpdatedAt)
  const { data, error } = await write.select('id').single()
  if (error || !data) throw new Error('Subscription changes could not be saved')
}
