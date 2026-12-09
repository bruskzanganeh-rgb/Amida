/** Future estimates are keyed by today's date, never by the future event date. */
export function rateLookupDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid exchange rate date')
  }
  const today = new Date().toISOString().slice(0, 10)
  return date > today ? today : date
}

/** Shared provider lookup for browser proxy and server-side expense conversion. */
export async function fetchProviderRate(from: string, to: string, date: string): Promise<number> {
  let queryDate = rateLookupDate(date)
  if (from === to) return 1
  let lastError = 'Exchange rate unavailable'
  for (let attempt = 0; attempt < 7; attempt++) {
    const response = await fetch(`https://api.frankfurter.dev/v1/${queryDate}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
    if (response.ok) {
      const data = await response.json()
      const rate = data?.rates?.[to]
      if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) return rate
      lastError = 'Invalid exchange rate response'
    } else {
      lastError = `Failed to fetch exchange rate: ${response.statusText}`
    }
    const previous = new Date(queryDate)
    previous.setUTCDate(previous.getUTCDate() - 1)
    queryDate = previous.toISOString().slice(0, 10)
  }
  throw new Error(lastError)
}
