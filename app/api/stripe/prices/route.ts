import { NextResponse } from 'next/server'
import { getStripe } from '@/lib/stripe'
import type { BillingPrices } from '@/lib/billing-prices'
let cached: { expires: number; data: BillingPrices } | undefined
let loading: Promise<BillingPrices> | undefined
async function loadPrices(): Promise<BillingPrices> {
  const entries = await Promise.all((['pro','team'] as const).flatMap(plan => (['monthly','yearly'] as const).map(async interval => {
    const key = `STRIPE_${plan.toUpperCase()}_${interval.toUpperCase()}_PRICE_ID`
    const id = process.env[key] || process.env[`NEXT_PUBLIC_${key}`]
    if (!id) throw new Error('Missing configured price')
    const price = await getStripe().prices.retrieve(id)
    if (!price.active || price.unit_amount === null || price.recurring?.interval !== (interval === 'monthly' ? 'month' : 'year') || price.recurring.interval_count !== 1) throw new Error('Invalid configured price')
    return [`${plan}-${interval}`, {amount:price.unit_amount,currency:price.currency}] as const
  })))
  const prices = Object.fromEntries(entries) as BillingPrices
  await Promise.all((['monthly','yearly'] as const).map(async interval => {
    const id = process.env[`STRIPE_TEAM_MAX_${interval.toUpperCase()}_PRICE_ID`]
    if (!id) return
    const max = await getStripe().prices.retrieve(id)
    if (max.active && max.unit_amount !== null && max.recurring?.interval === (interval === 'monthly' ? 'month' : 'year') && max.recurring.interval_count === 1) {
      prices[`team-max-${interval}`] = { id: max.id, amount: max.unit_amount, currency: max.currency }
    }
  }))
  return prices
}
export async function GET() {
  try {
    if (!cached || cached.expires < Date.now()) {
      loading ||= loadPrices().finally(() => { loading = undefined })
      cached = {expires:Date.now()+60_000,data:await loading}
    }
    return NextResponse.json(cached.data)
  } catch { return NextResponse.json({error:'Prices temporarily unavailable'}, {status:503}) }
}
