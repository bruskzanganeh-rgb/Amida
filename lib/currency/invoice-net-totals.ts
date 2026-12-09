import { expenseTotals } from './expense-totals'

/** Net receivables: never substitute the gross total_base for a net amount. */
export function invoiceNetTotals(rows: { subtotal: number; currency: string | null; exchange_rate: number | null }[], baseCurrency: string) {
  return expenseTotals(rows.map(row => ({
    amount: row.subtotal,
    currency: row.currency,
    amount_base: row.exchange_rate !== null && Number.isFinite(row.exchange_rate) && row.exchange_rate > 0
      ? Math.round(row.subtotal * row.exchange_rate * 100) / 100 : null,
  })), baseCurrency)
}
