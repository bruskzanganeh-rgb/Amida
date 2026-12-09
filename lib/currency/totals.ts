/** Original-currency subtotals: never infer a conversion from a missing rate. */
export function currencyTotals(rows: { amount: number | null; currency: string | null }[]) {
  const totals = new Map<string, number>()
  for (const row of rows) {
    if (row.amount === null) continue
    const currency = row.currency?.trim().toUpperCase() || ''
    totals.set(currency, (totals.get(currency) ?? 0) + row.amount)
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount }))
}
