'use client'

import styles from './analytics-tables.module.css'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { useCompany } from '@/lib/hooks/use-company'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { Button } from '@/components/ui/button'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { StatCard } from '@/components/ui/stat-card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { BarChart3, TrendingUp, XCircle, Calendar, Music, CalendarClock, Wallet, HelpCircle } from 'lucide-react'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { chartBaseFee, allocateWorkedYear, chartWorkdayCount, hasIncompleteWorkDates } from '@/lib/currency/chart-fees'
import { expenseTotals } from '@/lib/currency/expense-totals'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { parseLocalDate } from '@/lib/dates'
import dynamic from 'next/dynamic'

const RevenueChart = dynamic(
  () => import('@/components/dashboard/revenue-chart').then((mod) => ({ default: mod.RevenueChart })),
  { ssr: false, loading: () => <div className="h-[300px] animate-pulse bg-muted rounded" /> },
)

const LazyBarChart = dynamic(() => import('@/components/analytics/top-clients-chart'), {
  ssr: false,
  loading: () => <div className="h-[160px] animate-pulse bg-muted rounded" />,
})

type Gig = {
  id: string
  date: string
  fee: number | null
  fee_base: number | null
  currency: string | null
  total_days: number
  gig_dates?: { date: string }[] | null
  project_name: string | null
  status: string
  position_id: string | null
  client: { id: string; name: string } | null
  gig_type: { name: string }
  position: { id: string; name: string } | null
}

type Invoice = {
  invoice_date: string
  subtotal: number
  total_base: number | null
  exchange_rate: number | null
  client: { id: string; name: string } | null
}

type Client = { id: string; name: string }
type Position = { id: string; name: string }

export function AnalyticsContent() {
  const t = useTranslations('analytics')
  const tc = useTranslations('common')
  const tGig = useTranslations('gig')
  const tStatus = useTranslations('status')
  const formatLocale = useFormatLocale()
  const { symbol: currencySymbol, code: baseCurrency, perDayLabel } = useBaseCurrency()

  const [gigs, setGigs] = useState<Gig[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [positions, setPositions] = useState<Position[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedYear, setSelectedYear] = useState<string>(new Date().getFullYear().toString())
  const [selectedClient, setSelectedClient] = useState<string>('all')
  const [selectedPosition, setSelectedPosition] = useState<string>('all')
  const supabase = createClient()
  const { shouldFilter, currentUserId, loaded: filterReady, loadError: filterError, retry: retryFilter } = useGigFilter()
  const { userId, companyId, loading: companyLoading, error: companyError, mutate: retryCompany } = useCompany()
  const { loading: planLoading, loadError: planError, refresh: retryPlan } = useSubscription()
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loadedKey, setLoadedKey] = useState('')
  const requestKey = `${userId || ''}:${companyId || ''}:${shouldFilter}:${attempt}`
  const ready = filterReady && !companyLoading && !planLoading && !!userId && currentUserId === userId && !!companyId
  const prerequisiteError = !!(filterError || companyError || planError)

  useEffect(() => {
    setSelectedClient('all')
    setSelectedPosition('all')
  }, [userId, companyId])

  useEffect(() => {
    let cancelled = false
    setGigs([]); setInvoices([]); setClients([]); setPositions([])
    setLoadedKey(''); setLoadError(false); setLoading(true)
    if (!ready || prerequisiteError) return () => { cancelled = true }
    async function loadData() {
      try {

      let gigQuery = supabase
        .from('gigs')
        .select(
          `
          id,
          date,
          fee,
          fee_base,
          currency,
          total_days,
          gig_dates(date),
          project_name,
          status,
          position_id,
          client:clients(id, name),
          gig_type:gig_types(name),
          position:positions(id, name)
        `,
        )
        .neq('status', 'draft').eq('company_id', companyId!)
      if (shouldFilter && currentUserId) gigQuery = gigQuery.eq('user_id', currentUserId)

      let invoiceQuery = supabase
        .from('invoices')
        .select('invoice_date, subtotal, total_base, exchange_rate, client:clients(id, name)')
        .in('status', ['sent', 'paid']).eq('company_id', companyId!)
      if (shouldFilter && currentUserId) invoiceQuery = invoiceQuery.eq('user_id', currentUserId)

      const [gigsResult, invoicesResult, clientsResult, positionsResult] = await Promise.all([
        gigQuery.order('date', { ascending: false }),
        invoiceQuery.order('invoice_date', { ascending: false }),
        supabase.from('clients').select('id, name').eq('company_id', companyId!).order('name'),
        supabase.from('positions').select('id, name').eq('company_id', companyId!).order('sort_order'),
      ])

      if (cancelled) return
      if ([gigsResult, invoicesResult, clientsResult, positionsResult].some(result => result.error || !Array.isArray(result.data))) {
        throw new Error('Statistics unavailable')
      }
      setGigs(gigsResult.data as unknown as Gig[])
      setInvoices(invoicesResult.data as unknown as Invoice[])
      setClients(clientsResult.data!)
      setPositions(positionsResult.data!)
      setLoadedKey(requestKey)
      } catch {
        if (!cancelled) setLoadError(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadData()
    return () => { cancelled = true }
  }, [supabase, ready, prerequisiteError, companyId, shouldFilter, currentUserId, requestKey])

  // Get unique years from gigs and invoices
  const gigYears = gigs.flatMap(g => (g.gig_dates?.length ? g.gig_dates : [{ date: g.date }]).map(day => parseLocalDate(day.date).getFullYear()))
  const invoiceYears = invoices.map((inv) => parseLocalDate(inv.invoice_date).getFullYear())
  const years = [...new Set([...gigYears, ...invoiceYears])].sort((a, b) => b - a)

  // Filter gigs based on selected year, client and position
  const filteredGigs = gigs.filter((g) => {
    const yearMatch = selectedYear === 'all' || (['completed', 'invoiced', 'paid', 'accepted', 'tentative'].includes(g.status)
      ? (g.gig_dates?.length ? g.gig_dates : [{ date: g.date }]).some(day => day.date.slice(0, 4) === selectedYear)
      : g.date.slice(0, 4) === selectedYear)
    const clientMatch = selectedClient === 'all' || g.client?.id === selectedClient
    const positionMatch =
      selectedPosition === 'all' ||
      g.position_id === selectedPosition ||
      (selectedPosition === 'none' && !g.position_id)
    return yearMatch && clientMatch && positionMatch
  })

  // Calculate statistics
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const todayKey = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  const originalCompletedGigs = filteredGigs.filter((g) => ['completed', 'invoiced', 'paid'].includes(g.status))
  const completedGigs = originalCompletedGigs.map(g => allocateWorkedYear(g, selectedYear))
  const declinedGigs = filteredGigs.filter((g) => g.status === 'declined')

  const upcomingGigs = filteredGigs.filter(g => g.status === 'accepted').map(g => allocateWorkedYear(g, selectedYear, todayKey)).filter(g => g.total_days > 0)

  const tentativeGigs = filteredGigs.filter(g => g.status === 'tentative').map(g => allocateWorkedYear(g, selectedYear, todayKey)).filter(g => g.total_days > 0)

  const feeInBase = (g: Gig) => chartBaseFee(g, baseCurrency) ?? 0
  const hasMissingConversion = (rows: Gig[]) => rows.some(g => chartBaseFee(g, baseCurrency) === null)
  const displayTotals = (rows: Gig[]) => {
    const totals = expenseTotals(rows.map(g => ({ amount: g.fee ?? 0, amount_base: g.fee_base, currency: g.currency })), baseCurrency)
    return totals.length ? totals.map(row => `${row.amount.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} ${row.currency || '—'}`).join(' · ') : `0 ${baseCurrency}`
  }
  const incompleteDateGigs = gigs.filter(g => hasIncompleteWorkDates(g) &&
    ['completed', 'invoiced', 'paid', 'accepted', 'tentative'].includes(g.status) &&
    (selectedClient === 'all' || g.client?.id === selectedClient) &&
    (selectedPosition === 'all' || g.position_id === selectedPosition || (selectedPosition === 'none' && !g.position_id)))
  const missingConversionGigs = filteredGigs.filter(g => chartBaseFee(g, baseCurrency) === null)
  const totalRevenue = completedGigs.reduce((sum, g) => sum + feeInBase(g), 0)
  const totalDays = completedGigs.reduce((sum, g) => sum + g.total_days, 0)
  const avgPerDay = totalDays > 0 ? totalRevenue / totalDays : 0

  const upcomingDays = upcomingGigs.reduce((sum, g) => sum + g.total_days, 0)
  const nextGig =
    upcomingGigs.length > 0
      ? upcomingGigs.sort((a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime())[0]
      : null

  const tentativeDays = tentativeGigs.reduce((sum, g) => sum + g.total_days, 0)

  // Calculate best paying gigs per day
  const gigsWithDayRate = originalCompletedGigs
    .filter((g) => g.fee && chartWorkdayCount(g) > 0 && chartBaseFee(g, baseCurrency) !== null)
    .map((g) => ({
      ...g,
      feeBase: feeInBase(g),
      total_days: chartWorkdayCount(g),
      dayRate: feeInBase(g) / chartWorkdayCount(g),
    }))
    .sort((a, b) => b.dayRate - a.dayRate)
    .slice(0, 10)

  // Calculate position statistics
  const positionStats = positions
    .map((position) => {
      const positionGigs = completedGigs.filter((g) => g.position_id === position.id)
      const totalFee = positionGigs.reduce((sum, g) => sum + feeInBase(g), 0)
      const totalDaysForPosition = positionGigs.reduce((sum, g) => sum + g.total_days, 0)
      const avgPerDayForPosition = totalDaysForPosition > 0 ? totalFee / totalDaysForPosition : 0
      return {
        id: position.id,
        name: position.name,
        gigCount: positionGigs.length,
        totalDays: totalDaysForPosition,
        totalRevenue: totalFee,
        displayRevenue: displayTotals(positionGigs),
        missingConversion: hasMissingConversion(positionGigs),
        avgPerDay: avgPerDayForPosition,
      }
    })
    .filter((p) => p.gigCount > 0)
    .sort((a, b) => b.totalRevenue - a.totalRevenue)

  // Add "no position" stats
  const noPositionGigs = completedGigs.filter((g) => !g.position_id)
  const noPositionStats = {
    id: 'none',
    displayRevenue: displayTotals(noPositionGigs),
    missingConversion: hasMissingConversion(noPositionGigs),
    name: t('noPosition'),
    gigCount: noPositionGigs.length,
    totalDays: noPositionGigs.reduce((sum, g) => sum + g.total_days, 0),
    totalRevenue: noPositionGigs.reduce((sum, g) => sum + feeInBase(g), 0),
    avgPerDay:
      noPositionGigs.reduce((sum, g) => sum + g.total_days, 0) > 0
        ? noPositionGigs.reduce((sum, g) => sum + feeInBase(g), 0) /
          noPositionGigs.reduce((sum, g) => sum + g.total_days, 0)
        : 0,
  }

  const allPositionStats = noPositionGigs.length > 0 ? [...positionStats, noPositionStats] : positionStats

  // Top clients are computed from gigs (status invoiced/paid), consistent with
  // every other figure here, so a gig invoiced without an Amida invoice still
  // counts. completedGigs is already filtered by year/client/position.
  const clientRevenue: { [key: string]: { name: string; revenue: number } } = {}
  completedGigs.forEach((g) => {
    if (g.client && chartBaseFee(g, baseCurrency) !== null) {
      const id = g.client.id
      if (!clientRevenue[id]) clientRevenue[id] = { name: g.client.name, revenue: 0 }
      clientRevenue[id].revenue += feeInBase(g)
    }
  })
  const topClients = Object.values(clientRevenue)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5)

  if (prerequisiteError || loadError) return (
    <div role="alert" className="rounded-lg border p-4 space-y-3">
      <p>{t('loadError')}</p>
      <Button variant="outline" onClick={() => {
        if (filterError) retryFilter()
        if (companyError) void retryCompany()
        if (planError) void retryPlan()
        setAttempt(value => value + 1)
      }}>{tc('retry')}</Button>
    </div>
  )
  if (!ready || loading || loadedKey !== requestKey) return <div role="status" className="py-8 text-center text-muted-foreground">{tc('loading')}</div>

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div>
          <Select value={selectedYear} onValueChange={setSelectedYear}>
            <SelectTrigger>
              <SelectValue placeholder={t('selectYear')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allYears')}</SelectItem>
              {years.map((year) => (
                <SelectItem key={year} value={year.toString()}>
                  {year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Select value={selectedClient} onValueChange={setSelectedClient}>
            <SelectTrigger>
              <SelectValue placeholder={t('selectClient')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allClients')}</SelectItem>
              {clients.map((client) => (
                <SelectItem key={client.id} value={client.id}>
                  {client.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
          <div>
            <Select value={selectedPosition} onValueChange={setSelectedPosition}>
              <SelectTrigger>
                <SelectValue placeholder={t('selectPosition')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('allPositions')}</SelectItem>
                <SelectItem value="none">{t('noPosition')}</SelectItem>
                {positions.map((position) => (
                  <SelectItem key={position.id} value={position.id}>
                    {position.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
      </div>

      {!loading && missingConversionGigs.length > 0 && <div role="status" className="rounded-lg border p-3 text-sm space-y-2">
        <p>{t('missingConversionSummary')}</p>
        <ul className="space-y-1">{missingConversionGigs.map(g => <li key={g.id} className="flex flex-wrap justify-between gap-2">
          <span>{g.project_name || g.client?.name || g.date}</span><span className="tabular-nums">{displayTotals([g])}</span>
        </li>)}</ul>
      </div>}

      {incompleteDateGigs.length > 0 && <details className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">{t('incompleteDatesTitle', { count: incompleteDateGigs.length })}</summary>
        <p className="mt-2 text-muted-foreground">{t('incompleteDatesDescription')}</p>
        <ul className="mt-2 space-y-1">{incompleteDateGigs.map(g => <li key={g.id}>
          <a className="underline underline-offset-4" href={`/gigs?edit=${encodeURIComponent(g.id)}&from=statistics`}>{g.project_name || g.client?.name || g.date}</a>
        </li>)}</ul>
      </details>}
      {/* Revenue Chart */}
      <RevenueChart year={selectedYear} clientId={selectedClient} positionId={selectedPosition} />

      {loading ? (
        <div className="text-center py-8 text-muted-foreground">{tc('loading')}</div>
      ) : (
        <>
          {/* History */}
          <div className="grid gap-4 md:grid-cols-4">
            <StatCard
              label={t('completedRevenue')}
              icon={<TrendingUp className="h-4 w-4 text-muted-foreground" />}
              value={displayTotals(completedGigs)}
              subtext={t('completedGigsCount', { count: completedGigs.length })}
            />
            <StatCard
              label={t('completedDays')}
              icon={<Calendar className="h-4 w-4 text-muted-foreground" />}
              value={`${totalDays} ${tc(totalDays === 1 ? 'day' : 'days')}`}
              subtext={t('totalDaysCount')}
            />
            <StatCard
              label={tStatus('declined')}
              icon={<XCircle className="h-4 w-4 text-muted-foreground" />}
              value={t('declinedCount', { count: declinedGigs.length })}
              subtext={`${displayTotals(declinedGigs)} ${tc('total').toLowerCase()}`}
            />
            <StatCard
              label={t('avgPerDay')}
              icon={<BarChart3 className="h-4 w-4 text-muted-foreground" />}
              value={hasMissingConversion(completedGigs) ? '—' : `${avgPerDay.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} ${currencySymbol}`}
              subtext={t('avgPerWorkDay')}
            />
          </div>

          {/* Upcoming gigs */}
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-blue-900 dark:text-blue-100">
                  {t('upcomingRevenue')}
                </CardTitle>
                <Wallet className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-blue-900 dark:text-blue-100">
                  {displayTotals(upcomingGigs)}
                </div>
                <p className="text-xs text-blue-700 dark:text-blue-400">
                  {t('acceptedGigsCount', { count: upcomingGigs.length })}
                </p>
              </CardContent>
            </Card>

            <Card className="border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-blue-900 dark:text-blue-100">
                  {t('upcomingWorkDays')}
                </CardTitle>
                <CalendarClock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-blue-900 dark:text-blue-100">
                  {upcomingDays} {tc(upcomingDays === 1 ? 'day' : 'days')}
                </div>
                <p className="text-xs text-blue-700 dark:text-blue-400">
                  {nextGig
                    ? t('nextGig', { date: parseLocalDate(nextGig.date).toLocaleDateString(formatLocale) })
                    : t('noUpcomingGigs')}
                </p>
              </CardContent>
            </Card>

            <Card className="border-orange-200 dark:border-orange-800 bg-orange-50/50 dark:bg-orange-950/20">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium text-orange-900 dark:text-orange-100">
                  {tStatus('tentative')}
                </CardTitle>
                <HelpCircle className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-orange-900 dark:text-orange-100">
                  {t('tentativeCount', { count: tentativeGigs.length })}
                </div>
                <p className="text-xs text-orange-700 dark:text-orange-400">
                  {tentativeGigs.some(g => g.fee) ? displayTotals(tentativeGigs) : t('potentialDays', { count: tentativeDays })}
                </p>
              </CardContent>
            </Card>
          </div>

          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{t('upcomingBasisTitle')}</summary>
            <p className="mt-2 max-w-3xl leading-relaxed">{t('upcomingBasis')}</p>
          </details>

          {/* Best paying gigs per day */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5" />
                {t('bestPayingPerDay')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {gigsWithDayRate.length === 0 ? (
                <p className="text-muted-foreground text-center py-4">{t('noCompletedGigsWithFee')}</p>
              ) : (
                <Table className={styles.responsiveTable}>
                  <TableHeader className="hidden md:table-header-group">
                    <TableRow>
                      <TableHead>{tGig('project')}</TableHead>
                      <TableHead>{tGig('client')}</TableHead>
                      <TableHead>{tGig('type')}</TableHead>
                      <TableHead className="text-right">{tGig('fee')}</TableHead>
                      <TableHead className="text-right">{tc('days')}</TableHead>
                      <TableHead className="text-right">{t('perDay')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="block md:table-row-group">
                    {gigsWithDayRate.map((gig) => (
                      <TableRow key={gig.id} className="grid grid-cols-2 gap-x-3 py-3 md:table-row md:py-0">
                        <TableCell className="col-span-2 block whitespace-normal break-words px-0 py-1 font-medium md:table-cell md:p-2">
                          <a className="underline underline-offset-4" href={`/gigs?edit=${encodeURIComponent(gig.id)}&from=statistics`}>{gig.project_name || parseLocalDate(gig.date).toLocaleDateString(formatLocale)}</a>
                        </TableCell>
                        <TableCell className="col-span-2 block whitespace-normal break-words px-0 py-1 md:table-cell md:p-2">
                          <span className="text-xs text-muted-foreground md:hidden">{tGig('client')}: </span>
                          {gig.client?.name || (
                            <span className="text-muted-foreground italic">{tGig('notSpecified')}</span>
                          )}
                        </TableCell>
                        <TableCell className="col-span-2 block whitespace-normal break-words px-0 py-1 md:table-cell md:p-2"><span className="text-xs text-muted-foreground md:hidden">{tGig('type')}: </span>{gig.gig_type.name}</TableCell>
                        <TableCell data-numeric className="block whitespace-normal px-0 py-1 md:table-cell md:p-2 md:text-right">
                          <span className="block text-xs text-muted-foreground md:hidden">{tGig('fee')}</span>
                          {gig.feeBase.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} {currencySymbol}
                        </TableCell>
                        <TableCell data-numeric className="block px-0 py-1 md:table-cell md:p-2 md:text-right"><span className="block text-xs text-muted-foreground md:hidden">{tc('days')}</span>{gig.total_days}</TableCell>
                        <TableCell data-numeric className="col-span-2 block whitespace-normal px-0 py-1 font-semibold text-green-600 dark:text-green-400 md:table-cell md:p-2 md:text-right">
                          {gig.dayRate.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} {perDayLabel}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {/* Top 5 Clients (filtered) */}
          {topClients.length > 0 && (
            <Card>
              <CardHeader className="pb-2 pt-4">
                <CardTitle className="text-sm font-medium">{t('topClients')}</CardTitle>
              </CardHeader>
              <CardContent className="pb-4">
                <LazyBarChart
                  data={topClients}
                  formatLocale={formatLocale}
                  currencyLabel={currencySymbol}
                  revenueLabel={t('totalRevenue')}
                />
              </CardContent>
            </Card>
          )}

          {/* Position statistics */}
          {allPositionStats.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Music className="h-5 w-5" />
                  {t('statsByPosition')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table className={styles.responsiveTable}>
                  <TableHeader className="hidden md:table-header-group">
                    <TableRow>
                      <TableHead>{tGig('position')}</TableHead>
                      <TableHead className="text-right">{t('gigCount')}</TableHead>
                      <TableHead className="text-right">{tc('days')}</TableHead>
                      <TableHead className="text-right">{t('totalRevenue')}</TableHead>
                      <TableHead className="text-right">{t('avgPerDay')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="block md:table-row-group">
                    {allPositionStats.map((stat) => (
                      <TableRow key={stat.id} className="grid grid-cols-2 gap-x-3 py-3 md:table-row md:py-0">
                        <TableCell className="col-span-2 block whitespace-normal break-words px-0 py-1 font-medium md:table-cell md:p-2">{stat.name}</TableCell>
                        <TableCell data-numeric className="block px-0 py-1 md:table-cell md:p-2 md:text-right"><span className="block text-xs text-muted-foreground md:hidden">{t('gigCount')}</span>{stat.gigCount}</TableCell>
                        <TableCell data-numeric className="block px-0 py-1 md:table-cell md:p-2 md:text-right"><span className="block text-xs text-muted-foreground md:hidden">{tc('days')}</span>{stat.totalDays}</TableCell>
                        <TableCell data-numeric className="block whitespace-normal px-0 py-1 md:table-cell md:p-2 md:text-right"><span className="block text-xs text-muted-foreground md:hidden">{t('totalRevenue')}</span>
                          {stat.displayRevenue}
                        </TableCell>
                        <TableCell data-numeric className="block whitespace-normal px-0 py-1 font-semibold text-green-600 dark:text-green-400 md:table-cell md:p-2 md:text-right"><span className="block text-xs font-normal text-muted-foreground md:hidden">{t('avgPerDay')}</span>
                          {stat.missingConversion ? '—' : `${stat.avgPerDay.toLocaleString(formatLocale, { maximumFractionDigits: 2 })} ${perDayLabel}`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
