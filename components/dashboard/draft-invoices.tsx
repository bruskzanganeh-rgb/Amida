'use client'

import Link from 'next/link'
import useSWR from 'swr'
import { useTranslations } from 'next-intl'
import { ChevronRight } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useGigFilter } from '@/lib/hooks/use-gig-filter'
import { fmtFee } from '@/lib/currency/format'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function DraftInvoices({ className }: {className?:string}) {
  const t = useTranslations('dashboard')
  const { loaded, shouldFilter, currentUserId } = useGigFilter()
  const { data, error, mutate } = useSWR(loaded && currentUserId ? ['overview-drafts', currentUserId, shouldFilter] : null, async () => {
    let query = createClient().from('invoices')
      .select('id, invoice_number, total, currency, client:clients(name)', { count: 'exact' })
      .eq('status', 'draft')
    if (shouldFilter) query = query.eq('user_id', currentUserId)
    const result = await query.order('invoice_number', { ascending: false }).limit(3)
    if (result.error) throw result.error
    return result
  })
  if (!error && !data?.count) return null
  return <Card className={cn("py-3 gap-2",className)}>
    <CardHeader className="py-0 px-4">
      <div className="flex items-center justify-between gap-3">
        <CardTitle className="text-sm font-medium">{t('draftInvoices')}{data ? ` · ${data.count}` : ''}</CardTitle>
        <Link href="/finance?tab=invoices" className="text-xs text-muted-foreground hover:underline">{t('viewAll')}</Link>
      </div>
    </CardHeader>
    <CardContent className="px-4 pb-0">
      {error ? <div className="text-sm"><p>{t('draftLoadError')}</p><Button variant="ghost" onClick={() => mutate()}>{t('retryDrafts')}</Button></div> :
        <div className="divide-y divide-border">{data?.data.map(invoice => <Link
          key={invoice.id} href={`/finance?tab=invoices&edit=${invoice.id}`}
          className="flex min-h-11 items-center gap-3 py-2 hover:bg-muted/50 rounded-md"
        >
          <div className="min-w-0 flex-1"><p className="text-sm font-medium truncate">{invoice.client?.name || t('draftInvoices')}</p><p className="text-xs text-muted-foreground">#{invoice.invoice_number} · {t('draftNotSent')}</p></div>
          <span className="text-xs tabular-nums shrink-0">{fmtFee(invoice.total, invoice.currency)}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Link>)}</div>}
    </CardContent>
  </Card>
}
