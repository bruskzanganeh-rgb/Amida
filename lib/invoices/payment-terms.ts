const DAY_MS = 24 * 60 * 60 * 1000

function toUtcDay(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!match) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

/**
 * Payment terms actually agreed on an invoice: the number of days between
 * invoice date and due date. The client's default terms are only a fallback,
 * because the terms can be changed per invoice.
 */
export function invoicePaymentTermsDays(
  invoiceDate: string | null | undefined,
  dueDate: string | null | undefined,
  fallback?: number | null,
): number | null {
  const from = invoiceDate ? toUtcDay(invoiceDate) : null
  const to = dueDate ? toUtcDay(dueDate) : null
  if (from !== null && to !== null && to >= from) {
    return Math.round((to - from) / DAY_MS)
  }
  return fallback ?? null
}
