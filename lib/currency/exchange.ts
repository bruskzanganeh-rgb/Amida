import { fetchProviderRate, rateLookupDate } from './provider'
import { createClient } from '@/lib/supabase/client'

export type SupportedCurrency = 'SEK' | 'EUR' | 'USD' | 'DKK' | 'NOK' | 'GBP' | 'CHF' | 'CZK' | 'PLN' | 'BRL'

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [
  'SEK',
  'EUR',
  'USD',
  'DKK',
  'NOK',
  'GBP',
  'CHF',
  'CZK',
  'PLN',
  'BRL',
]

export const CURRENCY_SYMBOLS: Record<SupportedCurrency, string> = {
  SEK: 'SEK', // Use code for consistency with NOK/DKK (all "kr" locally)
  EUR: '€',
  USD: '$',
  DKK: 'DKK',
  NOK: 'NOK',
  GBP: '£',
  CHF: 'CHF',
  CZK: 'Kč',
  PLN: 'zł',
  BRL: 'R$',
}

export function formatCurrency(amount: number, currency: SupportedCurrency, locale = 'sv-SE'): string {
  const symbol = CURRENCY_SYMBOLS[currency]
  const formatted = amount.toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 })

  // For EUR, USD, GBP, BRL, put symbol before amount
  if (currency === 'EUR' || currency === 'USD' || currency === 'GBP' || currency === 'BRL') {
    return `${symbol}${formatted}`
  }
  // For other currencies, put symbol after
  return `${formatted} ${symbol}`
}

/**
 * Fetch exchange rate via our server-side proxy route.
 * Uses /api/exchange-rate which proxies Frankfurter (avoids client-side CSP issues).
 * Returns the rate: 1 unit of `from` = X units of `to`.
 */
async function fetchRateFromAPI(from: SupportedCurrency, to: SupportedCurrency, date: string): Promise<number> {
  if (from === to) return 1.0

  const url = `/api/exchange-rate?from=${from}&to=${to}&date=${date}`
  const response = await fetch(url)

  if (!response.ok) {
    throw new Error(`Failed to fetch exchange rate: ${response.statusText}`)
  }

  const data = await response.json()
  if (typeof data.rate !== 'number' || !Number.isFinite(data.rate) || data.rate <= 0) {
    throw new Error('Invalid exchange rate response')
  }
  return data.rate
}

/**
 * Get exchange rate with DB caching.
 * 1. Check exchange_rates table
 * 2. If not found, fetch from API and cache
 * 3. Return rate
 */
export async function getRate(from: SupportedCurrency, to: SupportedCurrency, date: string): Promise<number> {
  date = rateLookupDate(date)
  if (from === to) return 1.0

  const supabase = createClient()

  // Check cache
  const { data: cached } = await supabase
    .from('exchange_rates')
    .select('rate')
    .eq('base_currency', from)
    .eq('target_currency', to)
    .eq('source', 'frankfurter_verified_v1')
    .eq('date', date)
    .single()

  if (cached && Number.isFinite(Number(cached.rate)) && Number(cached.rate) > 0) return Number(cached.rate)

  // Fetch from API
  try {
    const rate = await fetchRateFromAPI(from, to, date)

    // The authenticated server proxy owns cache writes.
    return rate
  } catch (error) {
    console.error('Failed to fetch exchange rate:', error)
    // Re-read only the requested date: the proxy may have cached it before
    // its response failed. Never substitute an older day silently.
    const { data: fallback } = await supabase
      .from('exchange_rates')
      .select('rate')
      .eq('base_currency', from)
      .eq('target_currency', to)
      .eq('source', 'frankfurter_verified_v1')
      .eq('date', date)
      .single()

    if (fallback && Number.isFinite(Number(fallback.rate)) && Number(fallback.rate) > 0) return Number(fallback.rate)

    throw new Error(`No exchange rate available for ${from}→${to} on ${date}`)
  }
}

/**
 * Convert an amount from one currency to another using the rate for a specific date.
 */
export async function convert(
  amount: number,
  from: SupportedCurrency,
  to: SupportedCurrency,
  date: string,
): Promise<{ converted: number; rate: number }> {
  if (!Number.isFinite(amount)) throw new Error('Invalid conversion amount')
  const rate = await getRate(from, to, date)
  if (!Number.isFinite(amount * rate)) throw new Error('Invalid converted amount')
  return {
    converted: Math.round(amount * rate * 100) / 100,
    rate,
  }
}

/**
 * Server-side rate fetching (for API routes).
 * Uses the same provider/date lookup as the authenticated browser proxy.
 */
export async function getRateServer(from: SupportedCurrency, to: SupportedCurrency, date: string): Promise<number> {
  if (from === to) return 1.0

  // For server routes, hit Frankfurter directly (no proxy needed, no client CSP)
  return fetchProviderRate(from, to, date)
}
