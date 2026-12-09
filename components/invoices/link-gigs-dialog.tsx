'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { Loader2, Link2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { parseLocalDate } from '@/lib/dates'
import { useDateLocale } from '@/lib/hooks/use-date-locale'
import { formatCurrency, type SupportedCurrency } from '@/lib/currency/exchange'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'

type LinkableInvoice = {
  id: string
  invoice_number: number
  client_id: string
  client: { name: string }
}

type GigRow = {
  id: string
  date: string
  start_date: string | null
  end_date: string | null
  fee: number | null
  currency: string | null
  project_name: string | null
  status: string
}

/** Links gigs of the invoice's client to an existing invoice, e.g. one sent outside Amida. */
export function LinkGigsDialog({
  invoice,
  onOpenChange,
  onSuccess,
}: {
  invoice: LinkableInvoice | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const t = useTranslations('invoice')
  const tc = useTranslations('common')
  const dateLocale = useDateLocale()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [linked, setLinked] = useState<GigRow[]>([])
  const [available, setAvailable] = useState<GigRow[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!invoice) return
    let cancelled = false
    const supabase = createClient()
    setLoading(true)
    setSelected(new Set())
    ;(async () => {
      try {
        const [{ data: links, error: linkError }, { data: legacy, error: legacyError }] = await Promise.all([
          supabase.from('invoice_gigs').select('gig_id, invoice_id'),
          supabase.from('invoices').select('id, gig_id').not('gig_id', 'is', null),
        ])
        if (linkError || legacyError) throw linkError || legacyError
        const mine = new Set<string>()
        const taken = new Set<string>()
        for (const l of links || []) (l.invoice_id === invoice.id ? mine : taken).add(l.gig_id)
        for (const l of legacy || []) if (l.gig_id) (l.id === invoice.id ? mine : taken).add(l.gig_id)

        const { data: gigs, error } = await supabase
          .from('gigs')
          .select('id, date, start_date, end_date, fee, currency, project_name, status')
          .eq('client_id', invoice.client_id)
          .in('status', ['accepted', 'completed', 'invoiced', 'paid'])
          .order('date', { ascending: false })
          .limit(200)
        if (error) throw error
        if (cancelled) return
        const rows = (gigs || []) as GigRow[]
        setLinked(rows.filter((g) => mine.has(g.id)))
        // Only gigs no invoice covers yet can be added here.
        setAvailable(rows.filter((g) => !mine.has(g.id) && !taken.has(g.id) && g.status !== 'paid'))
      } catch {
        if (!cancelled) toast.error(t('errorOccurred'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [invoice, t])

  function label(g: GigRow) {
    const when =
      g.start_date && g.end_date && g.start_date !== g.end_date
        ? `${format(parseLocalDate(g.start_date), 'd MMM', { locale: dateLocale })} – ${format(parseLocalDate(g.end_date), 'd MMM yyyy', { locale: dateLocale })}`
        : format(parseLocalDate(g.date), 'd MMM yyyy', { locale: dateLocale })
    return g.project_name ? `${when} · ${g.project_name}` : when
  }

  async function save() {
    if (!invoice || selected.size === 0) return
    setSaving(true)
    try {
      const supabase = createClient()
      const { error } = await supabase.rpc('link_invoice_gigs', {
        p_invoice_id: invoice.id,
        p_gig_ids: [...selected],
      })
      if (error) throw error
      toast.success(t('linkEvents.saved', { count: selected.size }))
      onSuccess()
      onOpenChange(false)
    } catch {
      toast.error(t('errorOccurred'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!invoice} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('linkEvents.title', { number: invoice?.invoice_number ?? '' })}</DialogTitle>
          <DialogDescription>{t('linkEvents.description', { client: invoice?.client.name ?? '' })}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="max-h-[50vh] space-y-4 overflow-y-auto">
            {linked.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t('linkEvents.alreadyLinked')}
                </p>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {linked.map((g) => (
                    <li key={g.id} className="flex justify-between gap-3">
                      <span className="truncate">{label(g)}</span>
                      {g.fee != null && (
                        <span className="shrink-0">
                          {formatCurrency(g.fee, (g.currency || 'SEK') as SupportedCurrency)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {available.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('linkEvents.none')}</p>
            ) : (
              <ul className="space-y-2">
                {available.map((g) => (
                  <li key={g.id}>
                    <label className="flex cursor-pointer items-center gap-3 text-sm">
                      <Checkbox
                        checked={selected.has(g.id)}
                        onCheckedChange={(checked) => {
                          const next = new Set(selected)
                          if (checked) next.add(g.id)
                          else next.delete(g.id)
                          setSelected(next)
                        }}
                      />
                      <span className="flex-1 truncate">{label(g)}</span>
                      {g.fee != null && (
                        <span className="shrink-0 font-medium">
                          {formatCurrency(g.fee, (g.currency || 'SEK') as SupportedCurrency)}
                        </span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {tc('cancel')}
          </Button>
          <Button onClick={save} disabled={saving || selected.size === 0}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />}
            {t('linkEvents.save', { count: selected.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
