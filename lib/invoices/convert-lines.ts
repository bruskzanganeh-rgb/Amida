/** Convert the currently edited amounts together; never replace edits with source gig/receipt amounts. */
export async function convertInvoiceLines<T extends { amount: string }>(
  lines: T[], from: string, to: string,
  getRate: (from: string, to: string) => Promise<number>,
): Promise<T[]> {
  if (from === to) return lines
  if (lines.some(line => line.amount.trim() && !Number.isFinite(Number(line.amount)))) {
    throw new Error('Invalid invoice line amount')
  }
  if (lines.every(line => !line.amount.trim())) return lines
  const rate = await getRate(from, to)
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('Invalid exchange rate')
  return lines.map(line => {
    if (!line.amount.trim()) return line
    const converted = Math.round(Number(line.amount) * rate * 100) / 100
    if (!Number.isFinite(converted)) throw new Error('Converted amount out of range')
    return { ...line, amount: String(converted) }
  })
}
