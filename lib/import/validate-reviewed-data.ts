import { SUPPORTED_CURRENCIES } from '@/lib/currency/exchange'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validate reviewed values without recomputing amounts or rejecting credits.
 * Empty optional dates retain the import's existing defaults. */
export function reviewedImportError(type: string, data: Record<string, unknown>): string | null {
  const dates = type === 'expense' ? ['date'] : type === 'invoice' ? ['invoiceDate', 'dueDate'] : ['documentDate']
  for (const field of dates) {
    const value = data[field]
    if (value === null || value === undefined || value === '') continue
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return `Check ${field}: use YYYY-MM-DD.`
    const parsed = new Date(value + 'T00:00:00Z')
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
      return `Check ${field}: this date does not exist.`
  }
  if (type !== 'document') {
    for (const field of ['subtotal', 'vatRate', 'vatAmount', 'total']) {
      if (typeof data[field] !== 'number' || !Number.isFinite(data[field]))
        return `Check ${field}: enter a valid number.`
    }
  }
  if (type === 'expense') {
    if (typeof data.supplier !== 'string') return 'Check supplier: enter a supplier name.'
    if (data.currency && (typeof data.currency !== 'string' || !/^[A-Z]{3}$/.test(data.currency)))
      return 'Check currency: use a three-letter currency code.'
  }
  if (type === 'invoice') {
    if (
      data.invoiceNumber !== null &&
      data.invoiceNumber !== undefined &&
      (!Number.isInteger(data.invoiceNumber) || Number(data.invoiceNumber) > 2147483646)
    )
      return 'Check invoice number: enter a valid whole number.'
    if (
      data.selectedClientId !== null &&
      data.selectedClientId !== undefined &&
      (typeof data.selectedClientId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.selectedClientId))
    )
      return 'Choose a valid client.'
    if (
      data.currency !== undefined &&
      (typeof data.currency !== 'string' || !(SUPPORTED_CURRENCIES as string[]).includes(data.currency))
    )
      return 'Check currency: choose a supported currency.'
    if (data.status !== undefined && data.status !== 'sent' && data.status !== 'paid')
      return 'Check status: choose sent or paid.'
    if (data.gigIds !== undefined) {
      if (
        !Array.isArray(data.gigIds) ||
        data.gigIds.length > 100 ||
        data.gigIds.some((id) => typeof id !== 'string' || !UUID.test(id))
      )
        return 'Choose valid events.'
      if (data.gigIds.length > 0 && (typeof data.selectedClientId !== 'string' || !data.selectedClientId))
        return 'Choose the client of the linked events.'
    }
  }
  return null
}
