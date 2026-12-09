import { createAdminClient } from '@/lib/supabase/admin'
import { fetchProviderRate, rateLookupDate } from '@/lib/currency/provider'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

const SUPPORTED = new Set(['SEK', 'EUR', 'USD', 'DKK', 'NOK', 'GBP', 'CHF', 'CZK', 'PLN', 'BRL'])

/**
 * Server-side proxy for Frankfurter exchange rate API.
 * Avoids client-side CSP restrictions and keeps external APIs off the browser.
 *
 * GET /api/exchange-rate?from=EUR&to=SEK&date=2026-04-09
 */
export async function GET(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for') || 'unknown'
  const { success } = rateLimit(`exchange-rate:${ip}`, 60, 60_000)
  if (!success) return rateLimitResponse()

  // Require auth to prevent abuse
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const date = searchParams.get('date')

  if (!from || !to || !date) {
    return NextResponse.json({ error: 'Missing from, to, or date parameter' }, { status: 400 })
  }
  if (!SUPPORTED.has(from) || !SUPPORTED.has(to)) {
    return NextResponse.json({ error: 'Unsupported currency' }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: 'Invalid date format (expected yyyy-MM-dd)' }, { status: 400 })
  }

  if (from === to) {
    return NextResponse.json({ rate: 1.0 })
  }

  try {
    const lookupDate = rateLookupDate(date)
    const rate = await fetchProviderRate(from, to, lookupDate)
    // Best-effort cache only: a storage failure must not discard a valid provider rate.
    try {
      const { error } = await createAdminClient().from('exchange_rates').upsert({
        base_currency: from, target_currency: to, date: lookupDate, rate,
        source: 'frankfurter_verified_v1', user_id: null, created_at: new Date().toISOString(),
      }, { onConflict: 'base_currency,target_currency,date' })
      if (error) console.error('Exchange cache write failed', error.code)
    } catch { console.error('Exchange cache unavailable') }
    return NextResponse.json({ rate })
  } catch (error) {
    console.error('Exchange rate fetch error:', error)
    return NextResponse.json({ error: 'Could not fetch exchange rate' }, { status: 502 })
  }
}
