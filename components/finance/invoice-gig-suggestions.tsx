'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { format } from 'date-fns'
import { createClient } from '@/lib/supabase/client'
import { parseLocalDate } from '@/lib/dates'
import { useDateLocale } from '@/lib/hooks/use-date-locale'
import { formatCurrency, type SupportedCurrency } from '@/lib/currency/exchange'
import { Checkbox } from '@/components/ui/checkbox'

type Gig = {
  id: string
  date: string
  start_date: string | null
  end_date: string | null
  fee: number | null
  travel_expense: number | null
  currency: string | null
  project_name: string | null
}

/**
 * In the PDF import review: completed events of the matched client that no
 * invoice covers yet. Ticking them links the imported invoice to them, so they
 * leave "To invoice". An event whose fee equals the invoice amount is suggested.
 */
export function InvoiceGigSuggestions({
  clientId,
  subtotal,
  currency,
  value,
  onChange,
}: {
  clientId: string
  subtotal: number
  currency: string
  value: string[] | undefined
  onChange: (gigIds: string[]) => void
}) {
  const t = useTranslations('invoice')
  const dateLocale = useDateLocale()
  const [gigs, setGigs] = useState<Gig[] | null>(null)

  useEffect(() => {
    let cancelled = false
    const supabase = createClient()
    ;(async () => {
      const [{ data: links }, { data: legacy }, { data, error }] = await Promise.all([
        supabase.from('invoice_gigs').select('gig_id'),
        supabase.from('invoices').select('gig_id').not('gig_id', 'is', null),
        supabase
          .from('gigs')
          .select('id, date, start_date, end_date, fee, travel_expense, currency, project_name')
          .eq('client_id', clientId)
          .eq('status', 'completed')
          .order('date', { ascending: false })
          .limit(50),
      ])
      if (cancelled) return
      if (error) {
        setGigs([])
        return
      }
      const taken = new Set<string>([
        ...(links || []).map((l: { gig_id: string }) => l.gig_id),
        ...(legacy || []).map((l: { gig_id: string | null }) => l.gig_id || ''),
      ])
      setGigs(((data || []) as Gig[]).filter((g) => !taken.has(g.id)))
    })()
    return () => {
      cancelled = true
    }
  }, [clientId])

  // Pre-select once: the single event whose fee (+ travel) matches the invoice amount.
  useEffect(() => {
    if (!gigs || value !== undefined) return
    // Amounts are only comparable within the same currency.
    const matches = gigs.filter((g) => {
      if ((g.currency || 'SEK') !== currency) return false
      const fee = (g.fee || 0) + (g.travel_expense || 0)
      return Math.abs(fee - subtotal) < 1 || Math.abs((g.fee || 0) - subtotal) < 1
    })
    onChange(matches.length === 1 ? [matches[0].id] : [])
  }, [gigs, value, subtotal, currency, onChange])

  if (!gigs || gigs.length === 0) return null
  const selected = new Set(value || [])

  return (
    <div className="mt-3 md:ml-8 rounded-md border border-dashed p-3">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">{t('importLink.title')}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{t('importLink.hint')}</p>
      <ul className="mt-2 space-y-1.5">
        {gigs.map((g) => {
          const when =
            g.start_date && g.end_date && g.start_date !== g.end_date
              ? `${format(parseLocalDate(g.start_date), 'd MMM', { locale: dateLocale })} – ${format(parseLocalDate(g.end_date), 'd MMM yyyy', { locale: dateLocale })}`
              : format(parseLocalDate(g.date), 'd MMM yyyy', { locale: dateLocale })
          return (
            <li key={g.id}>
              <label className="flex cursor-pointer items-center gap-3 text-sm">
                <Checkbox
                  checked={selected.has(g.id)}
                  onCheckedChange={(checked) => {
                    const next = new Set(selected)
                    if (checked) next.add(g.id)
                    else next.delete(g.id)
                    onChange([...next])
                  }}
                />
                <span className="flex-1 truncate">{g.project_name ? `${when} · ${g.project_name}` : when}</span>
                {g.fee != null && (
                  <span className="shrink-0 text-muted-foreground">
                    {formatCurrency(g.fee, (g.currency || 'SEK') as SupportedCurrency)}
                  </span>
                )}
              </label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
