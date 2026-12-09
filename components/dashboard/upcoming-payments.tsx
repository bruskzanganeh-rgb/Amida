'use client'

import Link from 'next/link'
import useSWR from 'swr'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/badge'
import { Clock, AlertTriangle, CheckCircle } from 'lucide-react'
import { daysUntilDate } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { formatCurrency, type SupportedCurrency } from '@/lib/currency/exchange'
import { expenseTotals } from '@/lib/currency/expense-totals'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'

type Invoice = {
  id: string
  invoice_number: number
  total: number
  total_base: number | null
  currency: string | null
  due_date: string
  status: string
  client: { name: string } | null
}

export function UpcomingPayments({ className }: { className?: string }) {
  const t = useTranslations('dashboard')
  const tc = useTranslations('common')
  const formatLocale = useFormatLocale()
  const { code: baseCurrency } = useBaseCurrency()
  const { loaded, currentUserId, shouldFilter } = useGigFilter()
  const { data, error, isLoading, mutate } = useSWR(
    loaded && currentUserId ? ['overview-unpaid', currentUserId, shouldFilter] : null,
    async () => {
      let query = createClient().from('invoices')
        .select('id, invoice_number, total, total_base, currency, due_date, status, client:clients(name)')
        .in('status', ['sent', 'overdue'])
      if (shouldFilter) query = query.eq('user_id', currentUserId)
      const result = await query.order('due_date', { ascending: true }).limit(8)
      if (result.error) throw result.error
      return result.data as unknown as Invoice[]
    },
    { shouldRetryOnError: false },
  )
  const invoices = data || []
  const loading = !loaded || !currentUserId || isLoading

  function getDaysUntilDue(dueDate: string): number {
    return daysUntilDate(dueDate)
  }

  function getStatusBadge(daysUntil: number) {
    if (daysUntil < 0) {
      return (
        <Badge variant="destructive" className="text-[10px]">
          <AlertTriangle className="w-3 h-3 mr-1" />
          {Math.abs(daysUntil)} {t('daysLate')}
        </Badge>
      )
    }
    if (daysUntil === 0) {
      return (
        <Badge className="bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/30 text-[10px]">
          <Clock className="w-3 h-3 mr-1" />
          {tc('today')}
        </Badge>
      )
    }
    if (daysUntil <= 7) {
      return (
        <Badge variant="secondary" className="text-[10px]">
          <Clock className="w-3 h-3 mr-1" />
          {daysUntil}d
        </Badge>
      )
    }
    return (
      <Badge className="bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px]">
        <CheckCircle className="w-3 h-3 mr-1" />
        {daysUntil}d
      </Badge>
    )
  }

  const unpaidTotals = expenseTotals(invoices.map(inv => ({ amount: inv.total, amount_base: inv.total_base, currency: inv.currency })), baseCurrency)

  return (
    <Card data-dashboard-summary-card="unpaid" className={cn(className)}>
      <CardHeader className="px-4 py-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-medium">{t('nextUnpaidInvoices')}</CardTitle>
          <span className="text-sm font-semibold">
            {!loading && !error && <>
            {unpaidTotals.map(({ amount, currency }) => `${amount.toLocaleString(formatLocale)} ${currency || '—'}`).join(' · ') || `0 ${baseCurrency}`}
            </>}
          </span>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-0 flex-1 flex flex-col" style={{ minHeight: 0 }}>
        {error ? <div role="alert" className="text-sm"><p>{t('unpaidLoadError')}</p><Button variant="outline" onClick={() => mutate()}>{t('retryDrafts')}</Button></div> : loading ? (
          <div className="space-y-2">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="flex items-center justify-between py-2 px-3 rounded-lg bg-secondary/50">
                <Skeleton className="h-4 w-24" />
                <div className="flex items-center gap-2">
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-5 w-12 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : invoices.length === 0 ? (
          <div className="flex items-center gap-2 py-1 text-muted-foreground">
            <CheckCircle className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <p className="text-xs">{t('allPaid')}</p>
          </div>
        ) : (
          <div className="flex-1 relative" style={{ minHeight: 0 }}>
            <div className="max-h-[220px] overflow-y-auto space-y-1.5 pr-1">
              {invoices.map((invoice) => {
                const daysUntil = getDaysUntilDue(invoice.due_date)
                return (
                  <Link
                    key={invoice.id}
                    href={`/finance?tab=invoices&edit=${invoice.id}`}
                    className={`flex min-h-11 items-center justify-between gap-2 py-2 px-3 rounded-lg text-xs transition-colors ${
                      daysUntil < 0 ? 'bg-red-500/10' : 'bg-secondary/50 hover:bg-secondary'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium truncate block">{invoice.client?.name && <span className="sr-only">#{invoice.invoice_number} </span>}{invoice.client?.name || `#${invoice.invoice_number}`}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 max-w-[66%]">
                      <span className="font-semibold">
                        {invoice.currency ? formatCurrency(invoice.total, invoice.currency as SupportedCurrency) : `${invoice.total.toLocaleString(formatLocale)} —`}
                      </span>
                      {getStatusBadge(daysUntil)}
                    </div>
                  </Link>
                )
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
