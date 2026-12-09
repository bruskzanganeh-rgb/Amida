import { currencyTotals } from './totals'

/** Use stored conversions when present, preserving zero. Otherwise retain the
 * original currency instead of silently labelling it as company currency. */
export function expenseTotals(rows: { amount: number; currency: string | null; amount_base: number | null }[], baseCurrency: string) {
  const base = baseCurrency.toUpperCase()
  return currencyTotals(rows.map(row => {
    const currency = row.currency?.trim().toUpperCase() || ''
    if (currency === base) return { amount: row.amount, currency: base }
    if (currency && row.amount_base !== null && Number.isFinite(row.amount_base)) return { amount: row.amount_base, currency: base }
    return { amount: row.amount, currency }
  }))
}
