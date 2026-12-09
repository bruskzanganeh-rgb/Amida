/** Display only a breakdown that reconciles with the authoritative invoice totals.
 * Manual/imported corrections must never be replaced by recalculated row VAT.
 */
export function invoiceVatDisplay(
  lines: { amount: number; vat_rate: number | null; is_vat_exempt?: boolean }[],
  subtotal: number,
  vatAmount: number,
  reverseCharge = false,
) {
  const round = (n: number) => Math.round(n * 100) / 100
  const groups = new Map<number, { rate: number; basis: number; amount: number }>()
  for (const line of lines) {
    const rate = reverseCharge || line.is_vat_exempt ? 0 : (line.vat_rate ?? 0)
    const group = groups.get(rate) || { rate, basis: 0, amount: 0 }
    group.basis += line.amount
    group.amount += line.amount * rate / 100
    groups.set(rate, group)
  }
  const rows = [...groups.values()].sort((a,b) => a.rate - b.rate).map(g => ({ ...g, basis: round(g.basis), amount: round(g.amount) }))
  const reconciles = lines.length > 0 && round(lines.reduce((sum,l) => sum+l.amount,0)) === round(subtotal)
    && round(rows.reduce((sum,g) => sum+g.amount,0)) === round(vatAmount)
  return { groups: reconciles ? rows : [], amount: vatAmount }
}
