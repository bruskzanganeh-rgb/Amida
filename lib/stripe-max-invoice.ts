import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'

export async function paidMaxPeriod(stripe: Stripe, invoice: Stripe.Invoice) {
  const maxPrices = [process.env.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID, process.env.STRIPE_TEAM_MAX_YEARLY_PRICE_ID].filter((id):id is string => !!id)
  const contract = invoice.parent?.subscription_details?.subscription
  if (!maxPrices.length || invoice.status !== 'paid' || typeof contract !== 'string' || typeof invoice.customer !== 'string') return

  const lines = invoice.lines.has_more ? stripe.invoices.listLineItems(invoice.id) : invoice.lines.data
  let end = 0
  let paidPrice: string | undefined
  for await (const line of lines) {
    const price = line.pricing?.price_details?.price
    const id = typeof price === 'string' ? price : price?.id
    if (!id || !maxPrices.includes(id)) continue
    if (!line.parent?.subscription_item_details || line.amount <= 0 || line.quantity !== 1) continue
    if (line.period.end > end) { end = line.period.end; paidPrice = id }
  }
  if (!end || !paidPrice) return

  return {
    p_contract: contract, p_customer: invoice.customer, p_price: paidPrice,
    p_end: new Date(end * 1000).toISOString(),
  }
}

export async function recordPaidMaxInvoice(stripe: Stripe, db: SupabaseClient, invoice: Stripe.Invoice) {
  const period = await paidMaxPeriod(stripe, invoice)
  if (!period) return
  const result = await db.rpc('record_paid_max_period', period)
  if (result.error) throw result.error
}
