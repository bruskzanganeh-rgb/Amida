import type { createAdminClient } from '@/lib/supabase/admin'
import { getStripe } from '@/lib/stripe'

const testCompany = '11111111-1111-1111-1111-111111111111'

export async function adminSubscriptionReport(db: ReturnType<typeof createAdminClient>) {
  const pageSize = 500
  const rows = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db
      .from('subscriptions')
      .select('plan,status,payment_provider,stripe_subscription_id,stripe_price_id,cancel_at_period_end,admin_override')
      .or(`company_id.is.null,company_id.neq.${testCompany}`)
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error || !data) throw new Error('Subscription report unavailable')
    rows.push(...data)
    if (data.length < pageSize) break
  }
  const active = rows.filter((row) => row.status === 'active')
  const pro = active.filter((row) => row.plan === 'pro')
  const paid = active.filter((row) => row.payment_provider !== 'apple' && row.stripe_subscription_id)
  const totals = await recurringStripeTotals(paid.map((row) => row.stripe_price_id))
  return {
    ...totals,
    totalUsers: rows.length,
    proUsers: pro.length,
    freeUsers: rows.filter((row) => row.plan === 'free').length,
    adminSetPro: pro.filter((row) => row.admin_override).length,
    cancelingCount: active.filter((row) => row.cancel_at_period_end).length,
    pastDueCount: rows.filter((row) => row.status === 'past_due').length,
  }
}

export async function recurringStripeTotals(priceIds: (string | null)[]) {
  const quantities = new Map<string, number>()
  const unavailable = { mrr: null, arr: null, monthlySubscribers: null, yearlySubscribers: null }
  for (const id of priceIds) {
    if (!id) return unavailable
    quantities.set(id, (quantities.get(id) ?? 0) + 1)
  }

  let monthlySubscribers = 0
  let yearlySubscribers = 0
  let annualOre = 0
  try {
    for (const [id, quantity] of quantities) {
      const price = await getStripe().prices.retrieve(id)
      if (price.currency !== 'sek' || price.unit_amount === null || price.recurring?.interval_count !== 1)
        return unavailable
      if (price.recurring.interval === 'month') {
        monthlySubscribers += quantity
        annualOre += quantity * price.unit_amount * 12
      } else if (price.recurring.interval === 'year') {
        yearlySubscribers += quantity
        annualOre += quantity * price.unit_amount
      } else return unavailable
    }
  } catch {
    return unavailable
  }
  return { mrr: Math.round(annualOre / 12) / 100, arr: annualOre / 100, monthlySubscribers, yearlySubscribers }
}
