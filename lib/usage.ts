import { readTierLimits } from '@/lib/tier-limits'
import { getEffectiveSubscription } from '@/lib/effective-subscription'
import { createAdminClient } from '@/lib/supabase/admin'

type Plan = 'free' | 'pro' | 'team'

async function getTierLimits(supabaseAdmin: ReturnType<typeof createAdminClient>, plan: Plan) {
  const { data, error } = await supabaseAdmin
    .from('platform_config')
    .select('key, value')
    .in('key', [
      `${plan}_invoice_limit`,
      `${plan}_receipt_scan_limit`,
      `${plan}_email_send_limit`,
      `${plan}_storage_mb`,
    ])

  if (error) throw new Error('Could not load usage limits')
  const config: Record<string, string> = {}
  data?.forEach((d) => {
    config[d.key] = d.value
  })

  return readTierLimits(config, plan)
}

/** Trusted ceiling for the database's atomic email reservation. Zero is unlimited. */
export async function emailSendCeiling(userId: string, admin = createAdminClient()) {
  const { plan } = await getEffectiveSubscription(userId, admin)
  return (await getTierLimits(admin, plan)).emailSends
}

export async function incrementUsage(userId: string, type: 'invoice' | 'receipt_scan' | 'email_send', limit = Infinity) {
  const ceiling = limit === Infinity ? 0 : limit
  if (!Number.isSafeInteger(ceiling) || ceiling < 0) throw new Error('Invalid usage limit')
  const { data, error } = await createAdminClient().rpc('increment_server_usage', {
    p_user_id: userId, p_type: type, p_limit: ceiling,
  })
  if (error || typeof data !== 'boolean') throw new Error('Usage could not be recorded')
  if (!data) throw new Error('Usage limit reached')
}

export async function checkUsageLimit(
  userId: string,
  type: 'invoice' | 'receipt_scan' | 'email_send',
): Promise<{ allowed: boolean; current: number; limit: number }> {
  const supabaseAdmin = createAdminClient()
  const { plan } = await getEffectiveSubscription(userId, supabaseAdmin)

  const tierLimits = await getTierLimits(supabaseAdmin, plan)
  const rawLimitMap = {
    invoice: tierLimits.invoices,
    receipt_scan: tierLimits.receiptScans,
    email_send: tierLimits.emailSends,
  } as const
  const rawLimit = rawLimitMap[type]
  const limit = rawLimit === 0 ? Infinity : rawLimit

  if (limit === Infinity) {
    return { allowed: true, current: 0, limit: Infinity }
  }

  const now = new Date()
  const { data: usage, error } = await supabaseAdmin
    .from('usage_tracking')
    .select('invoice_count, receipt_scan_count, email_send_count')
    .eq('user_id', userId)
    .eq('year', now.getUTCFullYear())
    .eq('month', now.getUTCMonth() + 1)
    .maybeSingle()

  // No row yet (first use this month) is fine → count 0. But a real read error
  // must fail closed, otherwise a DB hiccup would grant unlimited usage.
  if (error) {
    console.error('Usage read failed — failing closed:', error)
    return { allowed: false, current: limit, limit }
  }

  const currentMap = {
    invoice: usage?.invoice_count || 0,
    receipt_scan: usage?.receipt_scan_count || 0,
    email_send: usage?.email_send_count || 0,
  } as const
  const current = currentMap[type]

  return { allowed: current < limit, current, limit }
}

export async function checkStorageQuota(userId: string, incomingBytes = 0): Promise<{
  allowed: boolean
  usedBytes: number
  limitBytes: number
  plan: string
}> {
  if (!Number.isSafeInteger(incomingBytes) || incomingBytes < 0) throw new Error('Invalid file size')
  const supabaseAdmin = createAdminClient()
  const { plan } = await getEffectiveSubscription(userId, supabaseAdmin)

  const tierLimits = await getTierLimits(supabaseAdmin, plan)
  const limitBytes = tierLimits.storageMb === 0 ? Infinity : tierLimits.storageMb * 1024 * 1024

  // Aggregate in PostgreSQL so the REST row limit cannot truncate usage.
  const { data: usedBytes, error } = await supabaseAdmin.rpc('storage_usage_bytes', { p_user_id: userId })
  if (error || typeof usedBytes !== 'number' || !Number.isSafeInteger(usedBytes) || usedBytes < 0) {
    throw new Error('Storage usage unavailable')
  }

  return { allowed: usedBytes < limitBytes && incomingBytes <= limitBytes - usedBytes, usedBytes, limitBytes, plan }
}
