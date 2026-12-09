import { currencyTotals } from './totals'

type ChartGig = {
  date: string; start_date?: string | null; fee: number | null; fee_base: number | null;
  currency: string | null; total_days?: number | null; gig_dates?: { date: string }[] | null;
}

/** A missing foreign conversion is unknown, never a base-currency amount. */
export function chartBaseFee(gig: ChartGig, baseCurrency: string): number | null {
  const currency = gig.currency?.trim().toUpperCase()
  if (currency === baseCurrency.toUpperCase()) return gig.fee ?? 0
  if (currency && gig.fee_base !== null && Number.isFinite(gig.fee_base)) return gig.fee_base
  if (gig.fee === null || gig.fee === 0) return 0
  return null
}

/** Keep excluded amounts visible, using the chart's existing date allocation. */
export function unconvertedChartFees(gigs: ChartGig[], baseCurrency: string, year: string, mode: 'invoice' | 'workday') {
  return currencyTotals(gigs.flatMap(gig => {
    if (chartBaseFee(gig, baseCurrency) !== null) return []
    const dates = mode === 'invoice' ? [{ date: gig.start_date || gig.date }] : gig.gig_dates?.length ? gig.gig_dates : [{ date: gig.date }]
    const daysInYear = dates.filter(day => year === 'all' || day.date.slice(0, 4) === year).length
    if (!daysInYear || (mode === 'workday' && !chartWorkdayCount(gig))) return []
    return [{ currency: gig.currency, amount: (gig.fee ?? 0) * daysInYear / (mode === 'workday' ? chartWorkdayCount(gig) : 1) }]
  }))
}

/** Recorded dates are authoritative; total_days is only a cached database summary. */
export function chartWorkdayCount(gig: ChartGig): number {
  return gig.gig_dates?.length || Math.max(0, gig.total_days || 0)
}

/** Summary uses the same recorded-day allocation as the Worked chart. */
export function allocateWorkedYear<T extends ChartGig>(gig: T, year: string, fromDate?: string): T {
  const dates = gig.gig_dates?.length ? gig.gig_dates : [{ date: gig.date }]
  const selectedDates = dates.filter(day => (year === 'all' || day.date.slice(0, 4) === year) && (!fromDate || day.date >= fromDate))
  const days = selectedDates.length
  const count = chartWorkdayCount(gig)
  const share = count > 0 ? days / count : 0
  return { ...gig, ...(fromDate && days ? { date: selectedDates.map(day => day.date).sort()[0] } : {}), total_days: days, fee: gig.fee === null ? null : gig.fee * share,
    fee_base: gig.fee_base === null ? null : gig.fee_base * share }
}

/** A single parent date cannot locate a multi-day (or unknown-day) fee by year. */
export function hasIncompleteWorkDates(gig: ChartGig): boolean {
  return !gig.gig_dates?.length && gig.total_days !== 1
}
