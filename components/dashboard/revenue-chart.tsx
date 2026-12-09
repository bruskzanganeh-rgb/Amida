'use client'

import { useEffect, useState } from 'react'
import { useReducedMotion } from 'framer-motion'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'
import {
  ComposedChart,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { useCompany } from '@/lib/hooks/use-company'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { Button } from '@/components/ui/button'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { chartBaseFee, unconvertedChartFees, chartWorkdayCount } from '@/lib/currency/chart-fees'
import { parseLocalDate } from '@/lib/dates'

type MonthlyRevenue = {
  month: string
  monthName: string
  revenue: number
  cumulative: number
}

type CompareRow = {
  monthName: string
  [year: string]: string | number
}

type ViewMode = 'invoice' | 'workday'
type ChartMode = 'timeline' | 'compare'

type InvoicedGigRow = {
  date: string
  start_date: string | null
  fee: number | null
  currency: string | null
  fee_base: number | null
  position_id: string | null
}

type GigRow = {
  date: string
  fee: number | null
  currency: string | null
  fee_base: number | null
  total_days: number | null
  gig_dates: { date: string }[] | null
}

const YEAR_COLORS = ['#3b82f6', '#8b5cf6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#6366f1']

type RevenueChartProps = {
  year?: string
  clientId?: string
  positionId?: string
}

export function RevenueChart({ year: yearProp, clientId, positionId }: RevenueChartProps = {}) {
  const t = useTranslations('dashboard')
  const reducedMotion = useReducedMotion()
  const monthNames = t.raw('monthNames') as string[]
  const formatLocale = useFormatLocale()
  const { symbol: baseCurrencySymbol, code: baseCurrency } = useBaseCurrency()
  const [unconverted, setUnconverted] = useState<{ currency: string; amount: number }[]>([])
  const [data, setData] = useState<MonthlyRevenue[]>([])
  const [compareData, setCompareData] = useState<CompareRow[]>([])
  const [compareYears, setCompareYears] = useState<string[]>([])
  const [localYear, setSelectedYear] = useState<string>(new Date().getFullYear().toString())
  const selectedYear = yearProp || localYear
  const [availableYears, setAvailableYears] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<ViewMode>('invoice')
  const [chartMode, setChartMode] = useState<ChartMode>('timeline')
  const [showRunningTotal, setShowRunningTotal] = useState(true)
  const supabase = createClient()
  const { shouldFilter, currentUserId, loaded: filterReady, loadError: filterError, retry: retryFilter } = useGigFilter()
  const { userId, companyId, loading: companyLoading, error: companyError, mutate: retryCompany } = useCompany()
  const { loading: planLoading, loadError: planError, refresh: retryPlan } = useSubscription()
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loadedKey, setLoadedKey] = useState('')
  const prerequisiteError = !!(filterError || companyError || planError)
  const ready = filterReady && !companyLoading && !planLoading && !!userId && currentUserId === userId && !!companyId
  const requestKey = JSON.stringify([userId, companyId, shouldFilter, selectedYear, viewMode, clientId, positionId, baseCurrency, monthNames, attempt])

  async function loadAvailableYears(isCurrent: () => boolean) {
    let invQuery = supabase.from('invoices').select('invoice_date').eq('company_id', companyId!).order('invoice_date', { ascending: true })
    if (shouldFilter && currentUserId) invQuery = invQuery.eq('user_id', currentUserId)
    const { data: invoices, error: invoiceError } = await invQuery
    if (!isCurrent()) return
    if (invoiceError || !Array.isArray(invoices)) throw new Error('Chart years unavailable')

    const gdQuery = supabase.from('gig_dates').select('date, gig:gigs!inner(user_id, company_id)').eq('gig.company_id', companyId!).order('date', { ascending: true })
    const { data: rawGigDates, error: datesError } = await gdQuery
    if (!isCurrent()) return
    if (datesError || !Array.isArray(rawGigDates)) throw new Error('Chart dates unavailable')
    const typedGigDates = (rawGigDates || []) as unknown as { date: string; gig: { user_id: string } | null }[]
    const gigDates =
      shouldFilter && currentUserId ? typedGigDates.filter((gd) => gd.gig?.user_id === currentUserId) : typedGigDates

    const invoiceYears = invoices?.map((inv) => parseLocalDate(inv.invoice_date).getFullYear().toString()) || []

    const gigYears = gigDates?.map((gd) => parseLocalDate(gd.date).getFullYear().toString()) || []

    const currentYearStr = new Date().getFullYear().toString()
    const years = [...new Set([...invoiceYears, ...gigYears, currentYearStr])].sort()

    setAvailableYears(years)
    if (!yearProp && selectedYear !== 'all' && years.length > 0 && !years.includes(selectedYear)) {
      setSelectedYear(years[years.length - 1])
    }
  }


  function buildCompareData(yearMonthData: { [yearMonth: string]: number }) {
    // yearMonthData keys are "YYYY-MM", values are amounts
    const yearSet = new Set<string>()
    const monthData: { [month: number]: { [year: string]: number } } = {}

    for (let i = 0; i < 12; i++) monthData[i] = {}

    Object.entries(yearMonthData).forEach(([key, value]) => {
      const [y, m] = key.split('-').map(Number)
      yearSet.add(y.toString())
      monthData[m - 1][y.toString()] = (monthData[m - 1][y.toString()] || 0) + value
    })

    const years = [...yearSet].sort()
    setCompareYears(years)

    const rows: CompareRow[] = []
    for (let i = 0; i < 12; i++) {
      const row: CompareRow = { monthName: monthNames[i] }
      years.forEach((y) => {
        row[y] = (monthData[i][y] || 0)
      })
      rows.push(row)
    }

    setCompareData(rows)
  }


  async function loadRevenueData(yearStr: string, isCurrent: () => boolean) {

    const isAll = yearStr === 'all'

    // "Invoiced" revenue is counted by gig status (invoiced/paid), so a gig that
    // was marked invoiced without generating an Amida invoice (e.g. invoiced
    // externally) still counts. Position lives on the gig, so no junction needed.
    let query = supabase
      .from('gigs')
      .select('date, start_date, fee, fee_base, currency, position_id, client_id')
      .in('status', ['invoiced', 'paid']).eq('company_id', companyId!)

    if (clientId && clientId !== 'all') {
      query = query.eq('client_id', clientId)
    }
    if (positionId && positionId !== 'all') {
      query = positionId === 'none' ? query.is('position_id', null) : query.eq('position_id', positionId)
    }
    if (shouldFilter && currentUserId) query = query.eq('user_id', currentUserId)

    const { data: gigs, error } = (await query) as unknown as { data: InvoicedGigRow[] | null; error: unknown }
    if (!isCurrent()) return
    if (error || !Array.isArray(gigs)) throw new Error('Chart revenue unavailable')

    setUnconverted(unconvertedChartFees(gigs || [], baseCurrency, yearStr, 'invoice'))
    const amountFor = (g: InvoicedGigRow) => chartBaseFee(g, baseCurrency) ?? 0

    if (isAll) {
      // Build year-month map for both timeline and compare
      const timelineData: { [key: string]: number } = {}
      gigs?.forEach((g) => {
        const d = parseLocalDate(g.start_date || g.date)
        const key = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}`
        timelineData[key] = (timelineData[key] || 0) + amountFor(g)
      })

      // Build compare data
      buildCompareData(timelineData)

      // Fill gaps for timeline
      const keys = Object.keys(timelineData).sort()
      if (keys.length > 0) {
        const [minY, minM] = keys[0].split('-').map(Number)
        const [maxY, maxM] = keys[keys.length - 1].split('-').map(Number)
        for (let y = minY; y <= maxY; y++) {
          const startM = y === minY ? minM : 1
          const endM = y === maxY ? maxM : 12
          for (let m = startM; m <= endM; m++) {
            const key = `${y}-${m.toString().padStart(2, '0')}`
            if (!(key in timelineData)) timelineData[key] = 0
          }
        }
      }

      let cumulative = 0
      const chartData: MonthlyRevenue[] = Object.keys(timelineData)
        .sort()
        .map((key) => {
          const [y, m] = key.split('-').map(Number)
          const revenue = timelineData[key]
          cumulative += revenue
          return {
            month: key,
            monthName: `${monthNames[m - 1]} ${y.toString().slice(-2)}`,
            revenue,
            cumulative,
          }
        })

      setData(chartData)
    } else {
      // Single year: 12 months
      const year = parseInt(yearStr)
      const monthlyData: { [key: number]: number } = {}
      for (let i = 0; i < 12; i++) monthlyData[i] = 0

      gigs?.forEach((g) => {
        const d = parseLocalDate(g.start_date || g.date)
        if (d.getFullYear() === year) monthlyData[d.getMonth()] += amountFor(g)
      })

      let cumulative = 0
      const chartData: MonthlyRevenue[] = Object.entries(monthlyData).map(([month, revenue]) => {
        cumulative += revenue
        return {
          month: (parseInt(month) + 1).toString().padStart(2, '0'),
          monthName: monthNames[parseInt(month)],
          revenue,
          cumulative,
        }
      })

      setData(chartData)
      setCompareData([])
      setCompareYears([])
    }

  }


  async function loadWorkdayData(yearStr: string, isCurrent: () => boolean) {

    const isAll = yearStr === 'all'
    const year = isAll ? 0 : parseInt(yearStr)

    let gigQuery = supabase
      .from('gigs')
      .select('date, fee, fee_base, currency, total_days, gig_dates(date)')
      .in('status', ['completed', 'invoiced', 'paid']).eq('company_id', companyId!)

    if (clientId && clientId !== 'all') {
      gigQuery = gigQuery.eq('client_id', clientId)
    }
    if (positionId && positionId !== 'all') {
      if (positionId === 'none') {
        gigQuery = gigQuery.is('position_id', null)
      } else {
        gigQuery = gigQuery.eq('position_id', positionId)
      }
    }
    if (shouldFilter && currentUserId) gigQuery = gigQuery.eq('user_id', currentUserId)

    const { data: gigs, error } = (await gigQuery) as unknown as { data: GigRow[] | null; error: unknown }
    if (!isCurrent()) return
    if (error || !Array.isArray(gigs)) throw new Error('Chart workdays unavailable')
    setUnconverted(unconvertedChartFees(gigs || [], baseCurrency, yearStr, 'workday'))

    if (isAll) {
      // Build year-month map
      const timelineData: { [key: string]: number } = {}

      gigs?.forEach((gig) => {
        const fee = chartBaseFee(gig, baseCurrency)
        const days = chartWorkdayCount(gig)
        if (!fee || !days) return
        const dayRate = fee / days

        const workDates = gig.gig_dates && gig.gig_dates.length > 0 ? gig.gig_dates : [{ date: gig.date }]
        workDates.forEach((gd) => {
          const d = parseLocalDate(gd.date)
          const key = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}`
          timelineData[key] = (timelineData[key] || 0) + dayRate
        })
      })

      // Build compare data
      buildCompareData(timelineData)

      // Fill gaps for timeline
      const keys = Object.keys(timelineData).sort()
      if (keys.length > 0) {
        const [minY, minM] = keys[0].split('-').map(Number)
        const [maxY, maxM] = keys[keys.length - 1].split('-').map(Number)
        for (let y = minY; y <= maxY; y++) {
          const startM = y === minY ? minM : 1
          const endM = y === maxY ? maxM : 12
          for (let m = startM; m <= endM; m++) {
            const key = `${y}-${m.toString().padStart(2, '0')}`
            if (!(key in timelineData)) timelineData[key] = 0
          }
        }
      }

      let cumulative = 0
      const chartData: MonthlyRevenue[] = Object.keys(timelineData)
        .sort()
        .map((key) => {
          const [y, m] = key.split('-').map(Number)
          const revenue = timelineData[key]
          cumulative += revenue
          return {
            month: key,
            monthName: `${monthNames[m - 1]} ${y.toString().slice(-2)}`,
            revenue,
            cumulative,
          }
        })

      setData(chartData)
    } else {
      // Single year: 12 months
      const monthlyData: { [key: number]: number } = {}
      for (let i = 0; i < 12; i++) monthlyData[i] = 0

      gigs?.forEach((gig) => {
        const fee = chartBaseFee(gig, baseCurrency)
        const days = chartWorkdayCount(gig)
        if (!fee || !days) return
        const dayRate = fee / days

        const workDates = gig.gig_dates && gig.gig_dates.length > 0 ? gig.gig_dates : [{ date: gig.date }]
        workDates.forEach((gd) => {
          const date = parseLocalDate(gd.date)
          if (date.getFullYear() === year) {
            const month = date.getMonth()
            monthlyData[month] += dayRate
          }
        })
      })

      let cumulative = 0
      const chartData: MonthlyRevenue[] = Object.entries(monthlyData).map(([month, revenue]) => {
        cumulative += revenue
        return {
          month: (parseInt(month) + 1).toString().padStart(2, '0'),
          monthName: monthNames[parseInt(month)],
          revenue,
          cumulative,
        }
      })

      setData(chartData)
      setCompareData([])
      setCompareYears([])
    }

  }


  // Reset chartMode when switching away from 'all'
  useEffect(() => {
    if (selectedYear !== 'all') {
      setChartMode('timeline')
    }
  }, [selectedYear])

  useEffect(() => {
    let active = true
    setLoading(true); setLoadError(false); setLoadedKey('')
    setData([]); setCompareData([]); setCompareYears([]); setAvailableYears([]); setUnconverted([])
    if (!ready || prerequisiteError) return () => { active = false }
    void (async () => {
      try {
        const isCurrent = () => active
        await Promise.all([
          loadAvailableYears(isCurrent),
          viewMode === 'invoice' ? loadRevenueData(selectedYear, isCurrent) : loadWorkdayData(selectedYear, isCurrent),
        ])
        if (active) { setLoadedKey(requestKey); setLoading(false) }
      } catch {
        if (active) { setLoadError(true); setLoading(false); active = false }
      }
    })()
    return () => { active = false }
    // requestKey includes every data/filter/locale dependency used by the loaders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, prerequisiteError, requestKey])

  const totalYearRevenue = data.reduce((sum, d) => sum + d.revenue, 0)
  const isAllYears = selectedYear === 'all'
  const isTimeline = isAllYears && chartMode === 'timeline' && data.length > 12
  const showCompare = isAllYears && chartMode === 'compare'
  const chartHeight = isTimeline ? 180 : 140

  if (prerequisiteError || loadError) return <Card><CardContent role="alert" className="p-4 space-y-3">
    <p>{t('chartLoadError')}</p>
    <Button variant="outline" onClick={() => {
      if (filterError) retryFilter()
      if (companyError) void retryCompany()
      if (planError) void retryPlan()
      setAttempt(value => value + 1)
    }}>{t('chartRetry')}</Button>
  </CardContent></Card>
  if (!ready || loading || loadedKey !== requestKey) return <Card><CardContent role="status" className="p-4"><Skeleton className="h-[180px] w-full" /><span className="sr-only">{t('chartLoading')}</span></CardContent></Card>

  return (
    <Card className="col-span-full">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-2 pt-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <CardTitle className="text-sm font-medium">
            {viewMode === 'invoice' ? t('invoiced') : t('worked')}
            {selectedYear !== 'all' ? ` ${selectedYear}` : ''}
          </CardTitle>
          <span className="text-sm font-semibold text-blue-600 dark:text-blue-400">
            {totalYearRevenue.toLocaleString(formatLocale)} {baseCurrencySymbol}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAllYears && (
            <div className="flex rounded-lg border overflow-hidden">
              <button
                aria-pressed={chartMode === 'timeline'}
                onClick={() => setChartMode('timeline')}
                className={`min-h-11 md:min-h-8 px-3 py-1.5 text-xs transition-colors ${
                  chartMode === 'timeline'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                }`}
              >
                {t('timeline')}
              </button>
              <button
                aria-pressed={chartMode === 'compare'}
                onClick={() => setChartMode('compare')}
                className={`min-h-11 md:min-h-8 px-3 py-1.5 text-xs transition-colors ${
                  chartMode === 'compare'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                }`}
              >
                {t('compare')}
              </button>
            </div>
          )}
          <div className="flex rounded-lg border overflow-hidden">
            <button
              aria-pressed={viewMode === 'invoice'}
                onClick={() => setViewMode('invoice')}
              className={`min-h-11 md:min-h-8 px-3 py-1.5 text-xs transition-colors ${
                viewMode === 'invoice'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('invoiced')}
            </button>
            <button
              aria-pressed={viewMode === 'workday'}
                onClick={() => setViewMode('workday')}
              className={`min-h-11 md:min-h-8 px-3 py-1.5 text-xs transition-colors ${
                viewMode === 'workday'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-muted-foreground hover:text-foreground'
              }`}
            >
              {t('worked')}
            </button>
          </div>
          {!showCompare && <label className="flex min-h-11 md:min-h-8 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={showRunningTotal} onChange={event => setShowRunningTotal(event.target.checked)} className="h-4 w-4 accent-primary" />
            {t('runningTotal')}
          </label>}
          {!yearProp && (
            <Select value={selectedYear} onValueChange={setSelectedYear}>
              <SelectTrigger className="h-7 text-xs" style={{ width: 115 }}>
                <SelectValue placeholder={t('year')} />
              </SelectTrigger>
              <SelectContent>
                {availableYears.map((year) => (
                  <SelectItem key={year} value={year}>
                    {year}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </CardHeader>
      <CardContent className="pb-3">
        {!loading && unconverted.length > 0 && <p role="status" className="mb-3 text-xs text-muted-foreground">
          {t('chartUnconverted', { amounts: unconverted.map(row => `${row.amount.toLocaleString(formatLocale)} ${row.currency || '—'}`).join(' · ') })}
        </p>}
        {loading ? (
          <div className="h-[160px] flex items-end gap-2 px-8 pb-4">
            {[40, 65, 85, 50, 70, 45, 55, 75, 60, 90, 72, 95].map((height, i) => (
              <div key={i} className="flex-1 flex flex-col items-center gap-1">
                <Skeleton className="w-full rounded-t" style={{ height: `${height}px` }} />
                <Skeleton className="h-2 w-6" />
              </div>
            ))}
          </div>
        ) : data.length === 0 ? (
          <p role="status" className="py-4 text-sm text-muted-foreground">{t('chartEmpty')}</p>
        ) : showCompare ? (
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={compareData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="monthName"
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => Number(value).toLocaleString(formatLocale, { notation: 'compact', maximumFractionDigits: 1 })}
                width={35}
              />
              <Tooltip
                formatter={(value: number, name: string) => [
                  `${value.toLocaleString(formatLocale)} ${baseCurrencySymbol}`,
                  name,
                ]}
                contentStyle={{
                  backgroundColor: 'var(--popover)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: 'var(--foreground)',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} iconSize={10} />
              {compareYears.map((year, i) => (
                <Bar
                  key={year}
                  dataKey={year}
                  fill={YEAR_COLORS[i % YEAR_COLORS.length]}
                  radius={[2, 2, 0, 0]}
                  maxBarSize={20}
                  isAnimationActive={!reducedMotion}
                animationDuration={800}
                  animationEasing="ease-out"
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height={chartHeight}>
            <ComposedChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis
                dataKey="monthName"
                tick={{ fontSize: isTimeline ? 9 : 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
                interval={isTimeline ? 2 : 0}
                angle={isTimeline ? -45 : 0}
                textAnchor={isTimeline ? 'end' : 'middle'}
                height={isTimeline ? 40 : 20}
              />
              <YAxis
                yAxisId="left"
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => Number(value).toLocaleString(formatLocale, { notation: 'compact', maximumFractionDigits: 1 })}
                width={35}
              />
              {showRunningTotal && <YAxis
                yAxisId="right"
                orientation="right"
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value) => Number(value).toLocaleString(formatLocale, { notation: 'compact', maximumFractionDigits: 1 })}
                width={35}
              />}
              <Tooltip
                formatter={(value: number, name: string) => [
                  `${value.toLocaleString(formatLocale)} ${baseCurrencySymbol}`,
                  name === 'revenue' ? (viewMode === 'invoice' ? t('invoiced') : t('worked')) : t('total'),
                ]}
                labelFormatter={(label) => (selectedYear !== 'all' ? `${label} ${selectedYear}` : label)}
                contentStyle={{
                  backgroundColor: 'var(--popover)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: 'var(--foreground)',
                }}
              />
              <Bar
                yAxisId="left"
                dataKey="revenue"
                fill="#3b82f6"
                radius={[3, 3, 0, 0]}
                maxBarSize={30}
                isAnimationActive={!reducedMotion}
                animationDuration={800}
                animationEasing="ease-out"
              />
              {showRunningTotal && <Line
                yAxisId="right"
                type="monotone"
                dataKey="cumulative"
                stroke="#10b981"
                strokeWidth={2}
                dot={false}
                isAnimationActive={!reducedMotion}
                animationDuration={1200}
                animationEasing="ease-out"
              />}
            </ComposedChart>
          </ResponsiveContainer>
        )}
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t('calculationDetails')}</summary>
          <p className="mt-2 leading-relaxed">{viewMode === 'invoice' ? t('invoicedDefinition') : t('workedDefinition')}</p>
        </details>
      </CardContent>
    </Card>
  )
}
