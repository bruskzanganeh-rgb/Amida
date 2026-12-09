import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/supabase'

export async function initializeAdminUser(
  client: SupabaseClient<Database>,
  input: { adminId: string; userId: string; email: string; companyName?: string; ownerUserId?: string },
): Promise<boolean> {
  const args = {
    p_admin_id: input.adminId, p_user_id: input.userId, p_email: input.email,
    p_company_name: input.companyName || '', p_owner_user_id: input.ownerUserId || null,
  }
  // The RPC commits all setup rows and its completion marker together. A lost
  // response can be retried without creating another auth account or sending mail.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await client.rpc('complete_admin_user_setup', args)
      if (!error && data === true) return true
    } catch { /* Retry only the idempotent database operation. */ }
  }
  return false
}

export async function registerAdminSetup(
  client: SupabaseClient<Database>,
  input: { requestId: string; adminId: string; email: string; companyName?: string; ownerUserId?: string; mode: 'create' | 'invite' },
): Promise<boolean> {
  const args = {
    p_request_id: input.requestId, p_admin_id: input.adminId, p_email: input.email,
    p_company_name: input.companyName || '', p_owner_user_id: input.ownerUserId || null, p_mode: input.mode,
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await client.rpc('register_admin_setup_request', args)
      if (!error && data === true) return true
    } catch { /* Retry only the same durable request, never authentication creation. */ }
  }
  return false
}

export async function resolveRejectedAdminSetup(
  client: SupabaseClient<Database>, requestId: string, adminId: string,
  error: { code?: string; status?: number } | null,
): Promise<boolean> {
  // Network errors, rate limits and provider/server failures are ambiguous.
  if (!error?.code || ![400, 422].includes(error.status || 0) ||
      !['weak_password', 'email_address_invalid', 'validation_failed'].includes(error.code)) return false
  try {
    const result = await client.rpc('reject_admin_setup_request', {
      p_request_id: requestId, p_admin_id: adminId, p_code: error.code,
    })
    return !result.error && result.data === true
  } catch { return false }
}
