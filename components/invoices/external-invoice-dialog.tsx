'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Loader2, FileUp, AlertTriangle } from 'lucide-react'
import { readJsonSafe } from '@/lib/http'
import { localToday } from '@/lib/dates'
import { formatCurrency, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type ExternalInvoiceGig = {
  id: string
  client_id: string
  client_name: string
  fee: number
  travel_expense?: number | null
  currency: string
  date: string
  project_name: string | null
}

type Fields = {
  invoiceNumber: string
  invoiceDate: string
  dueDate: string
  subtotal: string
  vatRate: string
  vatAmount: string
  total: string
  status: 'sent' | 'paid'
  currency: string
}

const EMPTY: Fields = {
  invoiceNumber: '',
  invoiceDate: '',
  dueDate: '',
  subtotal: '',
  vatRate: '',
  vatAmount: '',
  total: '',
  status: 'sent',
  currency: 'SEK',
}

function num(value: string): number {
  return Number(value.replace(',', '.'))
}

/**
 * Records an invoice that was sent outside Amida (for example through a Peppol
 * operator): the user uploads the PDF, checks the read values, and the invoice
 * is imported through the regular import route, linked to the chosen gigs.
 */
export function ExternalInvoiceDialog({
  gigs,
  onOpenChange,
  onSuccess,
}: {
  gigs: ExternalInvoiceGig[] | null
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}) {
  const t = useTranslations('invoice')
  const tc = useTranslations('common')
  const open = !!gigs && gigs.length > 0
  const [file, setFile] = useState<File | null>(null)
  const [fields, setFields] = useState<Fields>(EMPTY)
  const [analyzing, setAnalyzing] = useState(false)
  const [saving, setSaving] = useState(false)
  // One id per dialog session, so a retry after a network failure is recognised as the same import.
  const [importId, setImportId] = useState('')

  useEffect(() => {
    if (open) {
      setFile(null)
      setFields({ ...EMPTY, invoiceDate: localToday(), currency: gigs?.[0]?.currency || 'SEK' })
      setImportId(`external-${crypto.randomUUID()}`)
    }
  }, [open, gigs])

  const client = gigs?.[0]
  const feeSum = useMemo(() => (gigs || []).reduce((sum, g) => sum + (g.fee || 0) + (g.travel_expense || 0), 0), [gigs])
  const subtotal = num(fields.subtotal)
  // Fees and invoice amount are only comparable when everything is in one currency.
  const sameCurrency = (gigs || []).every((g) => (g.currency || 'SEK') === fields.currency)
  const mismatch =
    sameCurrency && fields.subtotal !== '' && Number.isFinite(subtotal) && Math.abs(subtotal - feeSum) >= 1

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields((f) => ({ ...f, [key]: value }))
  }

  async function analyze(selected: File) {
    setFile(selected)
    setAnalyzing(true)
    try {
      const formData = new FormData()
      formData.append('file', selected)
      const response = await fetch('/api/import/analyze', { method: 'POST', body: formData })
      const result = await readJsonSafe<{
        data?: Partial<{
          invoiceNumber: number
          invoiceDate: string
          dueDate: string
          subtotal: number
          vatRate: number
          vatAmount: number
          total: number
          currency: string
        }>
      }>(response)
      const d = response.ok ? result?.data : undefined
      if (!d) {
        toast.error(t('external.readFailed'))
        return
      }
      const str = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
      setFields((f) => ({
        ...f,
        invoiceNumber: d.invoiceNumber ? String(d.invoiceNumber) : f.invoiceNumber,
        invoiceDate: d.invoiceDate || f.invoiceDate,
        dueDate: d.dueDate || f.dueDate,
        subtotal: str(d.subtotal) || f.subtotal,
        vatRate: str(d.vatRate) || f.vatRate,
        vatAmount: str(d.vatAmount) || f.vatAmount,
        total: str(d.total) || f.total,
        currency: typeof d.currency === 'string' && /^[A-Z]{3}$/.test(d.currency) ? d.currency : f.currency,
      }))
    } catch {
      toast.error(t('external.readFailed'))
    } finally {
      setAnalyzing(false)
    }
  }

  const amounts = [fields.subtotal, fields.vatRate, fields.vatAmount, fields.total].map(num)
  const canSave =
    !!file &&
    !!client &&
    !analyzing &&
    !saving &&
    /^\d{4}-\d{2}-\d{2}$/.test(fields.invoiceDate) &&
    (fields.dueDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(fields.dueDate)) &&
    (fields.invoiceNumber === '' || /^\d+$/.test(fields.invoiceNumber)) &&
    amounts.every((n, i) => (i === 1 && fields.vatRate === '' ? true : Number.isFinite(n))) &&
    fields.total !== ''

  async function save() {
    if (!canSave || !file || !client || !gigs) return
    setSaving(true)
    try {
      const metadata = [
        {
          id: importId,
          type: 'invoice',
          suggestedFilename: file.name.replace(/\.[^.]+$/, ''),
          data: {
            invoiceNumber: fields.invoiceNumber ? Number(fields.invoiceNumber) : 0,
            clientName: client.client_name,
            selectedClientId: client.client_id,
            invoiceDate: fields.invoiceDate,
            dueDate: fields.dueDate,
            subtotal: num(fields.subtotal || '0'),
            vatRate: num(fields.vatRate || '0'),
            vatAmount: num(fields.vatAmount || '0'),
            total: num(fields.total),
            status: fields.status,
            currency: fields.currency,
            gigIds: gigs.map((g) => g.id),
          },
        },
      ]
      const formData = new FormData()
      formData.append('metadata', JSON.stringify(metadata))
      formData.append('skipDuplicates', 'false')
      formData.append(`file_${importId}`, file, file.name)
      const response = await fetch('/api/import/batch', { method: 'POST', body: formData })
      const result = await readJsonSafe<{ error?: string; results?: { success: boolean; error?: string }[] }>(response)
      const item = result?.results?.[0]
      if (!response.ok || !item?.success) {
        throw new Error(item?.error || result?.error || t('errorOccurred'))
      }
      toast.success(t('external.saved'))
      onSuccess()
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('errorOccurred'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('external.title')}</DialogTitle>
          <DialogDescription>{t('external.description')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <div className="font-medium">{client?.client_name}</div>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {(gigs || []).map((g) => (
                <li key={g.id} className="flex justify-between gap-3">
                  <span className="truncate">{g.project_name || g.date}</span>
                  <span className="shrink-0">{formatCurrency(g.fee, g.currency as SupportedCurrency)}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <Label htmlFor="external-invoice-file">{t('external.file')}</Label>
            <Input
              id="external-invoice-file"
              type="file"
              accept="application/pdf,image/*"
              className="mt-1"
              disabled={analyzing || saving}
              onChange={(e) => {
                const selected = e.target.files?.[0]
                if (selected) analyze(selected)
              }}
            />
            {analyzing && (
              <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('external.reading')}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="ext-number">{t('invoiceNumberShort')}</Label>
              <Input
                id="ext-number"
                inputMode="numeric"
                className="mt-1 font-mono"
                value={fields.invoiceNumber}
                onChange={(e) => set('invoiceNumber', e.target.value.trim())}
              />
            </div>
            <div>
              <Label>{t('statusLabel')}</Label>
              <Select value={fields.status} onValueChange={(v) => set('status', v as 'sent' | 'paid')}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sent">{t('status.sent')}</SelectItem>
                  <SelectItem value="paid">{t('status.paid')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="ext-date">{t('invoiceDate')}</Label>
              <Input
                id="ext-date"
                type="date"
                className="mt-1"
                value={fields.invoiceDate}
                onChange={(e) => set('invoiceDate', e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ext-due">{t('dueDate')}</Label>
              <Input
                id="ext-due"
                type="date"
                className="mt-1"
                value={fields.dueDate}
                onChange={(e) => set('dueDate', e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ext-subtotal">{t('subtotal')}</Label>
              <Input
                id="ext-subtotal"
                inputMode="decimal"
                className="mt-1 font-mono"
                value={fields.subtotal}
                onChange={(e) => set('subtotal', e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ext-vat">{t('vatAmount')}</Label>
              <Input
                id="ext-vat"
                inputMode="decimal"
                className="mt-1 font-mono"
                value={fields.vatAmount}
                onChange={(e) => set('vatAmount', e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ext-total">{tc('total')}</Label>
              <Input
                id="ext-total"
                inputMode="decimal"
                className="mt-1 font-mono"
                value={fields.total}
                onChange={(e) => set('total', e.target.value)}
              />
            </div>
            <div>
              <Label>{t('currency')}</Label>
              <Select value={fields.currency} onValueChange={(v) => set('currency', v)}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from(new Set([...SUPPORTED_CURRENCIES, fields.currency])).map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {mismatch && client && (
            <p className="flex items-start gap-2 rounded-md bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {t('external.amountMismatch', {
                invoice: formatCurrency(subtotal, fields.currency as SupportedCurrency),
                fees: formatCurrency(feeSum, client.currency as SupportedCurrency),
              })}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {tc('cancel')}
          </Button>
          <Button onClick={save} disabled={!canSave}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileUp className="mr-2 h-4 w-4" />}
            {t('external.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
