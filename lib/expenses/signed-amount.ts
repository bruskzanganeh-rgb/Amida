/** Refunds and credit notes are stored as expenses with a negative amount.
 * Forms show the amount without its sign next to an Expense/Refund choice. */

const MINUS = /^\s*[-−–]\s*/

/** Split what the user typed into the digits and whether a minus was given. */
export function splitTypedAmount(text: string): { text: string; negative: boolean } {
  return MINUS.test(text) ? { text: text.replace(MINUS, ''), negative: true } : { text, negative: false }
}

/** Read an unsigned amount. Returns null, never 0, for anything unclear:
 * empty, letters, or "1,234", which could be a thousands separator. */
export function parseAmount(text: string): number | null {
  const compact = text.replace(/\s/g, '').replace(',', '.')
  return /^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(compact) ? Number(compact) : null
}

export function signedAmount(text: string, isRefund: boolean): number | null {
  const amount = parseAmount(text)
  return amount === null ? null : withRefundSign(amount, isRefund)
}

export function withRefundSign(amount: number, isRefund: boolean): number {
  if (amount === 0) return 0 // never -0
  return isRefund ? -Math.abs(amount) : Math.abs(amount)
}

const round2 = (value: number) => Math.round(value * 100) / 100

/** Net, VAT and total from one typed field; NaN marks an unreadable amount so
 * that the import's validation stops it instead of saving 0. */
export function vatAmounts(field: 'total' | 'subtotal', value: number | null, vatRate: number) {
  if (value === null) return { subtotal: NaN, vatAmount: NaN, total: NaN }
  if (field === 'total') {
    const subtotal = round2(value / (1 + vatRate / 100))
    return { subtotal, vatAmount: round2(value - subtotal), total: value }
  }
  const vatAmount = round2(value * (vatRate / 100))
  return { subtotal: value, vatAmount, total: round2(value + vatAmount) }
}
