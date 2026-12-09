'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Calendar, Plus, Receipt, Music } from 'lucide-react'
import Link from 'next/link'
import { GigDialog } from '@/components/gigs/gig-dialog'
import { UploadReceiptDialog } from '@/components/expenses/upload-receipt-dialog'
import { format, isToday as isTodayFn } from 'date-fns'
import { useDateLocale } from '@/lib/hooks/use-date-locale'
import { DraftInvoices } from '@/components/dashboard/draft-invoices'
import { UpcomingPayments } from '@/components/dashboard/upcoming-payments'
import { WeekView } from '@/components/dashboard/week-view'
import { ActionRequiredCard, type NeedsActionGig, type PendingGig } from '@/components/dashboard/action-required-card'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { ListSkeleton } from '@/components/skeletons/list-skeleton'
import { PageTransition } from '@/components/ui/page-transition'
import { SponsorBanner } from '@/components/sponsor-banner'
import { UsageSummary } from '@/components/dashboard/usage-summary'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import { useCompany } from '@/lib/hooks/use-company'
import { expenseTotals } from '@/lib/currency/expense-totals'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'
import { daysUntilDate, localToday, parseLocalDate } from '@/lib/dates'

type UpcomingGig = {
  id: string
  date: string
  project_name: string | null
  fee: number | null
  fee_base: number | null
  currency: string | null
  client: { name: string } | null
  gig_type: { name: string } | null
}

function getDeadlineInfo(
  deadline: string | null,
  dateLocale: import('date-fns').Locale,
): { label: string; urgent: boolean; isKey: boolean } | null {
  if (!deadline) return null

  const deadlineDate = parseLocalDate(deadline)
  const diffDays = daysUntilDate(deadline)

  if (diffDays < 0) {
    return { label: 'overdue', urgent: true, isKey: true }
  } else if (diffDays === 0) {
    return { label: 'today', urgent: true, isKey: true }
  } else if (diffDays <= 2) {
    return { label: `${diffDays}d`, urgent: true, isKey: false }
  } else {
    return { label: format(deadlineDate, 'd/M', { locale: dateLocale }), urgent: false, isKey: false }
  }
}

function getGreeting(t: ReturnType<typeof useTranslations<'dashboard'>>): string {
  const hour = new Date().getHours()
  if (hour >= 5 && hour < 12) return t('goodMorning')
  if (hour >= 12 && hour < 18) return t('goodAfternoon')
  return t('goodEvening')
}

export default function DashboardPage() {
  const t = useTranslations('dashboard')
  const tGig = useTranslations('gig')
  const dateLocale = useDateLocale()
  const formatLocale = useFormatLocale()
  const { fullName } = useCompany()
  const { code: baseCurrency } = useBaseCurrency()

  const [upcomingGigs, setUpcomingGigs] = useState<UpcomingGig[]>([])
  const [upcomingDays, setUpcomingDays] = useState(0)
  const [pendingGigs, setPendingGigs] = useState<PendingGig[]>([])
  const [needsActionGigs, setNeedsActionGigs] = useState<NeedsActionGig[]>([])
  const [loading, setLoading] = useState(true)
  const [showGigDialog, setShowGigDialog] = useState(false)
  const [showReceiptDialog, setShowReceiptDialog] = useState(false)
  const supabase = createClient()
  const { shouldFilter, currentUserId } = useGigFilter()

  useEffect(() => {
    loadDashboardData()
    // Refresh data when app returns from background
    function onVisibility() {
      if (!document.hidden) loadDashboardData()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldFilter, currentUserId])

  function userFilter<T extends { eq: (col: string, val: string) => T }>(query: T): T {
    return shouldFilter && currentUserId ? query.eq('user_id', currentUserId) : query
  }

  async function loadDashboardData() {
    setLoading(true)

    const today = localToday()

    const [upcomingRes, pendingRes, needsActionRes] = await Promise.all([
      userFilter(
        supabase
          .from('gigs')
          .select('id, date, fee, fee_base, currency, project_name, client:clients(name), gig_type:gig_types(name)')
          .gte('date', today)
          .eq('status', 'accepted'),
      ).order('date', { ascending: true }),
      userFilter(
        supabase
          .from('gigs')
          .select('id, date, fee, currency, status, response_deadline, client:clients(name)')
          .in('status', ['pending', 'tentative']),
      )
        .order('response_deadline', { ascending: true, nullsFirst: false })
        .limit(5),
      userFilter(
        supabase
          .from('gigs')
          .select(
            'id, date, fee, status, currency, total_days, start_date, end_date, project_name, client:clients(name), gig_type:gig_types(name, color)',
          )
          .in('status', ['accepted', 'pending', 'tentative']),
      ).order('date', { ascending: false }),
    ])

    const upcomingList = (upcomingRes.data || []) as unknown as UpcomingGig[]
    setUpcomingGigs(upcomingList)

    setPendingGigs((pendingRes.data || []) as unknown as PendingGig[])

    const pastNeedingAction = ((needsActionRes.data || []) as unknown as NeedsActionGig[]).filter(
      (g) => (g.end_date || g.date) < today,
    )
    setNeedsActionGigs(pastNeedingAction)

    if (upcomingList.length > 0) {
      const gigDatesRes = await supabase
        .from('gig_dates')
        .select('date')
        .in(
          'gig_id',
          upcomingList.map((g) => g.id),
        )
        .gte('date', today)
      setUpcomingDays(new Set(gigDatesRes.data?.map((d) => d.date) || []).size)
    }

    setLoading(false)
  }

  async function updateGigStatus(gigId: string, status: string) {
    await supabase
      .from('gigs')
      .update({
        status: status as
          | 'tentative'
          | 'pending'
          | 'accepted'
          | 'declined'
          | 'completed'
          | 'invoiced'
          | 'paid'
          | 'draft',
      })
      .eq('id', gigId)
    loadDashboardData()
  }

  const isEmpty = !loading && upcomingGigs.length === 0 && pendingGigs.length === 0 && needsActionGigs.length === 0
  const actionCount = pendingGigs.length + needsActionGigs.length

  // Greeting
  const greeting = getGreeting(t)
  const firstName = fullName?.split(' ')[0] || null
  const nextGig = upcomingGigs[0] || null
  const nextGigIsToday = nextGig ? isTodayFn(new Date(nextGig.date)) : false

  function getNextGigText(): string | null {
    if (loading || !nextGig) return loading ? null : t('noUpcomingRelaxed')
    const gigLabel = nextGig.project_name || nextGig.client?.name || nextGig.gig_type?.name || ''
    if (nextGigIsToday) return t('nextGigToday', { name: gigLabel })
    const dateStr = format(new Date(nextGig.date), 'd MMM', { locale: dateLocale })
    return t('nextGig', { name: gigLabel, date: dateStr })
  }

  const greetingName = firstName ? `${greeting}, ${firstName}` : greeting
  const nextGigText = getNextGigText()

  return (
    <PageTransition>
      <div className="space-y-3">
        <section className="space-y-4 py-1">
          <div>
            <h1 className="text-xl md:text-2xl font-semibold tracking-tight">
              {isEmpty ? (firstName ? t('welcome', { name: firstName }) : t('welcomeAnonymous')) : greetingName}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {isEmpty ? t('welcomeHint') : nextGigText}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setShowReceiptDialog(true)} className="inline-flex min-h-11 whitespace-nowrap flex-1 sm:flex-none items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90">
              <Receipt className="h-4 w-4" />{t('scanReceipt')}
            </button>
            <button onClick={() => setShowGigDialog(true)} className="inline-flex min-h-11 whitespace-nowrap flex-1 sm:flex-none items-center justify-center gap-2 rounded-lg border bg-card px-4 text-sm font-medium transition-colors hover:bg-accent">
              <Plus className="h-4 w-4" />{t('newGig')}
            </button>
          </div>
        </section>

        {/* ── Usage Summary (free users only) ── */}
        <div>
          <UsageSummary />
        </div>

        {/* ── Action Required — before the overview grid ── */}
        <div>
          {actionCount > 0 && (
            <ActionRequiredCard
              pendingGigs={pendingGigs}
              needsActionGigs={needsActionGigs}
              dateLocale={dateLocale}
              formatLocale={formatLocale}
              onStatusChange={updateGigStatus}
              getDeadlineInfo={(deadline) => getDeadlineInfo(deadline, dateLocale)}
            />
          )}
        </div>

        {/* ── Main Grid: Gigs | Invoices | Week View ── */}
        <div
          className="grid min-w-0 grid-cols-1 items-start gap-3 md:grid-cols-2 md:items-stretch xl:grid-cols-3"
        >
          {/* Primary cards share a compact row on larger screens. */}
          <Card data-dashboard-summary-card="upcoming" className="min-w-0 gap-3 overflow-hidden py-4">
            <CardHeader className="px-4 py-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-primary" />
                  {t('upcoming')}
                </CardTitle>
                <span className="text-sm font-semibold tabular-nums">
                  {loading ? '—' : expenseTotals(upcomingGigs.map(g => ({ amount: g.fee ?? 0, amount_base: g.fee_base, currency: g.currency })), baseCurrency).map(row => `${row.amount.toLocaleString(formatLocale)} ${row.currency || '—'}`).join(' · ') || `0 ${baseCurrency}`}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {t('upcomingSummary', { gigs: upcomingGigs.length, days: upcomingDays })}
              </p>
            </CardHeader>
            <CardContent className="px-4 pb-0 flex-1 flex flex-col" style={{ minHeight: 0 }}>
              {loading ? (
                <ListSkeleton items={4} />
              ) : upcomingGigs.length === 0 ? (
                <div className="flex items-center gap-2 py-1 text-muted-foreground">
                  <Music className="h-4 w-4 shrink-0 opacity-50" />
                  <p className="text-xs">{tGig('noUpcoming')}</p>
                </div>
              ) : (
                <div className="flex-1 relative" style={{ minHeight: 0 }}>
                  <div className="max-h-[220px] space-y-0.5 overflow-y-auto pr-1">
                    {upcomingGigs.map((gig) => (
                      <Link
                        key={gig.id}
                        href="/gigs"
                        className="group flex items-center gap-3 py-2 px-3 rounded-lg text-xs hover:bg-secondary/80 transition-all duration-150"
                      >
                        <div className="w-1.5 h-1.5 rounded-full bg-primary/50 shrink-0" />
                        <span className="font-mono text-muted-foreground shrink-0 w-14">
                          {format(parseLocalDate(gig.date), 'd MMM', { locale: dateLocale })}
                        </span>
                        <span className="font-medium truncate flex-1">
                          {gig.project_name || gig.client?.name || gig.gig_type?.name || '—'}
                        </span>
                        {(gig.fee_base ?? gig.fee) != null && (
                          <span className="text-muted-foreground shrink-0 tabular-nums">
                            {expenseTotals([{ amount: gig.fee ?? 0, amount_base: gig.fee_base, currency: gig.currency }], baseCurrency).map(row => `${row.amount.toLocaleString(formatLocale)} ${row.currency || '—'}`).join(' · ')}
                          </span>
                        )}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <ErrorBoundary><UpcomingPayments className="min-w-0 gap-3 py-4" /></ErrorBoundary>
          <ErrorBoundary><DraftInvoices className="order-3 min-w-0 md:col-span-2 xl:order-4 xl:col-span-1 xl:col-start-2" /></ErrorBoundary>
          <Card data-dashboard-summary-card="week" className="order-4 min-w-0 gap-3 py-4 md:col-span-2 xl:order-3 xl:col-span-1">
            <CardContent className="px-4 py-0">
              <ErrorBoundary>
                <WeekView />
              </ErrorBoundary>
            </CardContent>
          </Card>
        </div>

      </div>

      <SponsorBanner />

      {/* Quick Action Dialogs — outside grid container */}
      <GigDialog gig={null} open={showGigDialog} onOpenChange={setShowGigDialog} onSuccess={loadDashboardData} />
      <UploadReceiptDialog open={showReceiptDialog} onOpenChange={setShowReceiptDialog} onSuccess={() => {}} />
    </PageTransition>
  )
}
