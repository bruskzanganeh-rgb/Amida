'use client'

import { useState, useEffect, useRef, type ComponentProps, type SetStateAction } from 'react'
import { useNavigationGuard } from 'nextjs-nav-guard'
import { selectableClients } from '@/lib/clients/selectable'
import { useTranslations } from 'next-intl'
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
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Loader2, Trash2, FileText, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { createClient } from '@/lib/supabase/client'
import { downloadFile } from '@/lib/download'
import { readJsonSafe } from '@/lib/http'
import { getRate, SUPPORTED_CURRENCIES, type SupportedCurrency } from '@/lib/currency/exchange'
import { InvoicePreview } from './invoice-preview'
import { convertInvoiceLines } from '@/lib/invoices/convert-lines'
import { useBaseCurrency } from '@/lib/hooks/use-base-currency'

const round2 = (n: number) => Math.round(n * 100) / 100

type Invoice = {
  id: string
  invoice_number: number
  invoice_date: string
  due_date: string
  paid_date: string | null
  subtotal: number
  vat_rate: number
  vat_amount: number
  total: number
  status: string
  client_id: string
  currency: string | null
  original_pdf_url: string | null
  pdf_url: string | null
  imported_from_pdf: boolean
  client: { id: string; name: string } | null
}

type Client = {
  archived_at?: string | null
  id: string
  name: string
}

type EditInvoiceDialogProps = {
  invoice: Invoice | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  clients: Client[]
}

export function EditInvoiceDialog({ invoice, open, onOpenChange, onSuccess, clients }: EditInvoiceDialogProps) {
  const t = useTranslations('invoice')
  const tc = useTranslations('common')
  const [saving, setSaving] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const supabase = createClient()
  const { code: baseCurrency } = useBaseCurrency()

  // PDF state
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [originalNeedsVerification, setOriginalNeedsVerification] = useState(false)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [hasPdf, setHasPdf] = useState(false)
  const [pdfSource, setPdfSource] = useState<'sent' | 'original' | null>(null)

  type PreviewCompany = ComponentProps<typeof InvoicePreview>['company']
  type PreviewClient = NonNullable<ComponentProps<typeof InvoicePreview>['client']> & { id: string; invoice_language?: string | null; reference_person?: string | null }
  const [previewCompany, setPreviewCompany] = useState<PreviewCompany>(null)
  const [previewClient, setPreviewClient] = useState<PreviewClient | null>(null)
  const [previewClientLoading, setPreviewClientLoading] = useState(false)
  const [previewClientError, setPreviewClientError] = useState(false)
  const editSession = useRef(0)
  const [converting, setConverting] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [formData, setFormDataState] = useState({
    invoice_number: 0,
    client_id: '',
    invoice_date: '',
    due_date: '',
    subtotal: 0,
    vat_rate: 25,
    vat_amount: 0,
    total: 0,
    status: 'draft',
    paid_date: '',
    currency: 'SEK',
  })
  function setFormData(value: SetStateAction<typeof formData>) { setDirty(true); setFormDataState(value) }
  function requestClose(next: boolean) {
    if (next) { onOpenChange(true); return }
    if (saving || deleting || converting) return
    if (dirty) { setDiscardOpen(true); return }
    onOpenChange(false)
  }
  const navigationGuard = useNavigationGuard({ enabled: open && (dirty || saving || converting || deleting) })
  // Raw display strings for the money fields so they can be cleared and accept
  // in-progress decimals; the field being typed keeps its raw string while the
  // coupled siblings are recomputed.
  const [subtotalStr, setSubtotalStr] = useState('')
  const [vatAmountStr, setVatAmountStr] = useState('')
  const [totalStr, setTotalStr] = useState('')
  const [invoiceNumberStr, setInvoiceNumberStr] = useState('')
  // Invoices with lines at different VAT rates can't be recomputed from a single
  // rate — doing so would overwrite the correct per-line VAT. Detect it and treat
  // net/VAT as independent inputs instead.
  const [hasMixedVat, setHasMixedVat] = useState(false)
  const [contentLoading, setContentLoading] = useState(true)
  const [contentError, setContentError] = useState(false)
  const [revision, setRevision] = useState(0)
  const [overrideTotals, setOverrideTotals] = useState(false)
  type EditableLine = { id?: string; description: string; amount: string; vat_rate: string; is_vat_exempt: boolean }
  const [editLines, setEditLines] = useState<EditableLine[]>([])
  const [extra, setExtra] = useState({ notes: '', reference_person_override: '', reverse_charge: false, customer_vat_number: '' })
  function calculatedTotals(rows: EditableLine[], reverseCharge = extra.reverse_charge) {
    const subtotal = round2(rows.reduce((sum,line) => sum + (Number(line.amount) || 0), 0))
    const vat_amount = reverseCharge ? 0 : round2(rows.reduce((sum,line) => sum + (line.is_vat_exempt ? 0 : (Number(line.amount) || 0) * (Number(line.vat_rate) || 0) / 100), 0))
    return { subtotal, vat_amount, total: round2(subtotal + vat_amount) }
  }
  function applyCalculatedTotals(rows: EditableLine[]) {
    const totals = calculatedTotals(rows)
    setFormData(current => ({ ...current, ...totals }))
    setSubtotalStr(String(totals.subtotal)); setVatAmountStr(String(totals.vat_amount)); setTotalStr(String(totals.total))
  }
  function changeLines(rows: EditableLine[]) {
    setDirty(true)
    setEditLines(rows)
    setHasMixedVat(new Set(rows.map(line => line.is_vat_exempt ? '0' : line.vat_rate)).size > 1)
    if (!overrideTotals) applyCalculatedTotals(rows)
  }

  async function changeCurrency(next: string) {
    if (next === formData.currency || converting || saving || contentLoading || contentError) return
    const session = editSession.current
    setConverting(true)
    try {
      // Convert corrected header amounts using the same single rate as the rows.
      const values = [...editLines, { amount: String(formData.subtotal) }, { amount: String(formData.vat_amount) }]
      const converted = await convertInvoiceLines(values, formData.currency, next,
        (from, to) => getRate(from as SupportedCurrency, to as SupportedCurrency, formData.invoice_date))
      if (session !== editSession.current) return
      toast.dismiss('edit-invoice-conversion')
      const rows = converted.slice(0, editLines.length) as EditableLine[]
      const subtotal = Number(converted[editLines.length].amount)
      const vat_amount = Number(converted[editLines.length + 1].amount)
      const totals = overrideTotals ? { subtotal, vat_amount, total: round2(subtotal + vat_amount) } : calculatedTotals(rows)
      setEditLines(rows)
      setFormData(current => ({ ...current, ...totals, currency: next }))
      setSubtotalStr(String(totals.subtotal)); setVatAmountStr(String(totals.vat_amount)); setTotalStr(String(totals.total))
    } catch { if (session === editSession.current) toast.error(t('invoiceConversionError'), { id: 'edit-invoice-conversion' }) }
    finally { if (session === editSession.current) setConverting(false) }
  }

  const statuses = [
    { value: 'draft', label: t('status.draft') },
    { value: 'sent', label: t('status.sent') },
    { value: 'paid', label: t('status.paid') },
    { value: 'overdue', label: t('status.overdue') },
  ]

  async function loadPdf(invoiceId: string, source: 'sent' | 'original', signal: AbortSignal) {
    setPdfLoading(true)
    setOriginalNeedsVerification(false)
    setPdfSource(source)
    try {
      const endpoint =
        source === 'sent' ? `/api/invoices/${invoiceId}/sent-pdf` : `/api/invoices/${invoiceId}/original-pdf`
      const response = await fetch(endpoint, { signal })
      if (signal.aborted) return
      if (response.ok) {
        const data = await readJsonSafe<{ url: string }>(response)
        if (signal.aborted) return
        setPdfUrl(data?.url ?? null)
        setPdfSource(source)
      } else {
        setOriginalNeedsVerification(source === 'original' && response.status === 409)
        setPdfUrl(null)
        setPdfSource(null)
      }
    } catch (error) {
      if (signal.aborted) return
      console.error('Error loading PDF:', error)
      setPdfUrl(null)
      setPdfSource(null)
    } finally {
      if (!signal.aborted) setPdfLoading(false)
    }
  }


  // Update form and load PDF when invoice changes
  useEffect(() => {
    let cancelled = false
    const pdfController = new AbortController()
    editSession.current += 1
    toast.dismiss('edit-invoice-conversion')
    setConverting(false)
    if (invoice && open) {
      setDirty(false)
      setDiscardOpen(false)
      setContentLoading(true)
      setContentError(false)
      setPreviewCompany(null)
      setFormDataState({
        invoice_number: invoice.invoice_number,
        client_id: invoice.client_id || '',
        invoice_date: invoice.invoice_date,
        due_date: invoice.due_date,
        subtotal: invoice.subtotal,
        vat_rate: invoice.vat_rate,
        vat_amount: invoice.vat_amount,
        total: invoice.total,
        status: invoice.status,
        paid_date: invoice.paid_date || '',
        currency: invoice.currency || 'SEK',
      })
      setSubtotalStr(invoice.subtotal ? String(invoice.subtotal) : '')
      setVatAmountStr(invoice.vat_amount ? String(invoice.vat_amount) : '')
      setTotalStr(invoice.total ? String(invoice.total) : '')
      setInvoiceNumberStr(String(invoice.invoice_number ?? ''))
      void Promise.all([
        supabase.from('invoices').select('*').eq('id', invoice.id).single(),
        supabase.from('invoice_lines').select('*').eq('invoice_id', invoice.id).order('sort_order'),
      ]).then(async ([header, rows]) => {
        if (cancelled) return
        if (header.error || rows.error || !header.data) throw new Error('Invoice unavailable')
        const current = header.data
        const { data: company, error: companyError } = await supabase.from('companies')
          .select('company_name,org_number,address,email,phone,bank_account,bankgiro,iban,bic,bank_address,vat_registration_number,late_payment_interest_text,our_reference')
          .eq('id', current.company_id!).single()
        if (cancelled) return
        if (companyError || !company) throw new Error('Company unavailable')
        setPreviewCompany(company)
        const loaded = (rows.data || []).map(line => ({ id: line.id, description: line.description, amount: String(line.amount), vat_rate: String(line.vat_rate ?? 0), is_vat_exempt: !!line.is_vat_exempt }))
        const totals = calculatedTotals(loaded, !!current.reverse_charge)
        setEditLines(loaded)
        setRevision(current.content_revision)
        setOverrideTotals(current.totals_overridden || !loaded.length || totals.subtotal !== current.subtotal || totals.vat_amount !== current.vat_amount)
        setHasMixedVat(new Set(loaded.map(line => line.is_vat_exempt ? '0' : line.vat_rate)).size > 1)
        setExtra({ notes: current.notes || '', reference_person_override: current.reference_person_override || '', reverse_charge: !!current.reverse_charge, customer_vat_number: current.customer_vat_number || '' })
        setFormDataState({ invoice_number: current.invoice_number, client_id: current.client_id, invoice_date: current.invoice_date, due_date: current.due_date, subtotal: current.subtotal, vat_rate: current.vat_rate, vat_amount: current.vat_amount, total: current.total, status: current.status || 'draft', paid_date: current.paid_date || '', currency: current.currency || baseCurrency })
        setSubtotalStr(String(current.subtotal)); setVatAmountStr(String(current.vat_amount)); setTotalStr(String(current.total)); setInvoiceNumberStr(String(current.invoice_number))
      }).catch(() => { if (!cancelled) setContentError(true) })
        .finally(() => { if (!cancelled) setContentLoading(false) })
      setPdfUrl(null)
      setPdfSource(null)
      setPdfLoading(false)
      const hasSentPdf = !!invoice.pdf_url
      const hasOriginalPdf = !!invoice.original_pdf_url
      setHasPdf(hasSentPdf || hasOriginalPdf)

      if (hasSentPdf) {
        loadPdf(invoice.id, 'sent', pdfController.signal)
      } else if (hasOriginalPdf) {
        loadPdf(invoice.id, 'original', pdfController.signal)
      } else {
        setPdfUrl(null)
        setPdfSource(null)
      }
    }
    return () => { cancelled = true; pdfController.abort(); editSession.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice, open])

  useEffect(() => {
    let cancelled = false
    setPreviewClient(null)
    setPreviewClientError(false)
    if (!open || !formData.client_id) { setPreviewClientLoading(false); return }
    setPreviewClientLoading(true)
    void supabase.from('clients').select('id,name,org_number,address,payment_terms,invoice_language,reference_person')
      .eq('id', formData.client_id).single().then(({data,error}) => {
        if (cancelled) return
        if (error || !data) setPreviewClientError(true)
        else setPreviewClient({ ...data, payment_terms: data.payment_terms ?? undefined })
        setPreviewClientLoading(false)
      })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, formData.client_id])

  // Clear state when dialog closes
  useEffect(() => {
    if (!open) {
      setPdfUrl(null)
      setHasPdf(false)
      setPdfSource(null)
    }
  }, [open])

  const handleSave = async () => {
    if (!invoice || saving || converting || contentLoading || contentError) return
    if (editLines.some(line => !line.description.trim() || !line.amount.trim() || !Number.isFinite(Number(line.amount)) || !line.vat_rate.trim() || !Number.isFinite(Number(line.vat_rate)) || Number(line.vat_rate)<0 || Number(line.vat_rate)>100)) {
      toast.error(t('editLineInvalid')); return
    }
    setSaving(true)

    try {
      // Recompute the base-currency amount so it stays correct when the total
      // or currency is edited (otherwise total_base/exchange_rate go stale).
      let exchangeRate = 1.0
      let totalBase = formData.total
      if (formData.currency && formData.currency !== baseCurrency) {
        try {
          exchangeRate = await getRate(
            formData.currency as SupportedCurrency,
            baseCurrency as SupportedCurrency,
            formData.invoice_date,
          )
          totalBase = Math.round(formData.total * exchangeRate * 100) / 100
        } catch {
          toast.error(t('exchangeRateError') || 'Could not fetch exchange rate')
          setSaving(false)
          return
        }
      }

      const { error } = await supabase.rpc('edit_invoice_with_lines', {
        p_id: invoice.id, p_revision: revision,
        p_invoice: { ...formData, ...extra, paid_date: formData.paid_date || null, total_base: totalBase, exchange_rate: exchangeRate },
        p_lines: editLines.map(line => ({ ...line, amount: Number(line.amount), vat_rate: Number(line.vat_rate) })),
        p_override_totals: overrideTotals,
      })

      if (error) throw error

      toast.success(t('invoiceUpdated'))
      onSuccess()
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('errorOccurred'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!invoice) return

    setDeleting(true)

    try {
      const { error } = await supabase.rpc('delete_invoice_with_links', { p_invoice_id: invoice.id })
      if (error) throw error

      toast.success(t('invoiceDeleted'))
      onSuccess()
      onOpenChange(false)
      document.dispatchEvent(new Event('gig-status-changed'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('errorOccurred'))
    } finally {
      setDeleting(false)
      setDeleteConfirmOpen(false)
    }
  }

  if (!invoice) return null

  return (
    <>
      <Dialog open={open} onOpenChange={requestClose}>
        <DialogContent className="sm:max-w-lg md:max-w-[900px] max-h-[90dvh] flex flex-col [&_input]:min-h-[44px] [&_input]:text-[16px] [&_button]:min-h-[44px] [&_button]:text-[14px] [&_label]:text-[13px] sm:[&_input]:min-h-8 sm:[&_input]:text-sm sm:[&_button]:min-h-8 sm:[&_button]:text-sm [&>[data-slot=dialog-close]]:min-w-[44px] [&>[data-slot=dialog-close]]:grid [&>[data-slot=dialog-close]]:place-items-center [&>[data-slot=dialog-close]]:top-2 [&>[data-slot=dialog-close]]:right-2">
          <DialogHeader>
            <DialogTitle>{t('editInvoice', { number: invoice.invoice_number })}</DialogTitle>
            <DialogDescription>
              {invoice.imported_from_pdf ? t('importedInvoice') : t('createdInvoice')}
            </DialogDescription>
          </DialogHeader>

          {converting && <p role="status" className="text-sm text-muted-foreground">{t('convertingInvoice')}</p>}
          {/* Scrollable content area */}
          <div className="overflow-y-auto flex-1 -mx-6 px-6">
            {hasPdf && <div className="md:hidden mb-3">
              {originalNeedsVerification ? <p role="status" className="text-sm text-muted-foreground">{t('originalNeedsVerification')}</p> : (
              <Button type="button" variant="outline" disabled={!pdfUrl || pdfLoading} onClick={() => pdfUrl && downloadFile(pdfUrl, `Invoice-${formData.invoice_number}.pdf`).catch(() => toast.error(t('errorOccurred')))}>
                <FileText className="size-4 mr-2"/>{pdfSource === 'sent' ? t('sentPdf') : t('originalPdf')}
              </Button>)}
            </div>}
            {/* 2-column layout: PDF | Form on desktop, stacked on mobile */}
            <div className="flex flex-col md:flex-row gap-6">
              {/* Left column: PDF preview (hidden on mobile) */}
              <div className={hasPdf ? "hidden md:block w-56 shrink-0 space-y-3" : "hidden"}>
                <Label className="text-sm font-medium">{pdfSource === 'sent' ? t('sentPdf') : t('originalPdf')}</Label>

                {pdfLoading ? (
                  <div className="flex flex-col items-center justify-center h-80 text-sm text-gray-500 dark:text-muted-foreground border rounded-lg">
                    <Loader2 className="h-6 w-6 animate-spin mb-2" />
                    {tc('loading')}
                  </div>
                ) : originalNeedsVerification ? (
                  <p role="status" className="text-sm text-muted-foreground">{t('originalNeedsVerification')}</p>
                ) : hasPdf && pdfUrl ? (
                  <div className="space-y-2">
                    <div className="relative h-80 border rounded-lg overflow-hidden bg-gray-100 dark:bg-muted">
                      <iframe
                        src={pdfUrl}
                        className="w-full h-full"
                        title={pdfSource === 'sent' ? t('sentPdf') : t('originalPdf')}
                      />
                      {pdfSource === 'sent' && (
                        <div className="absolute top-2 right-2 pointer-events-none">
                          <span className="bg-blue-600 text-white text-xs font-semibold px-2 py-1 rounded shadow-sm select-none">
                            {t('status.sent')}
                          </span>
                        </div>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full text-xs"
                      onClick={() => pdfUrl && downloadFile(pdfUrl, `Invoice-${formData.invoice_number}.pdf`).catch(() => toast.error(t('errorOccurred')))}
                    >
                      <ExternalLink className="h-3 w-3 mr-1" />
                      {t('openInNewWindow')}
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-80 text-sm text-gray-400 dark:text-muted-foreground border-2 border-dashed rounded-lg">
                    <FileText className="h-12 w-12 mb-2 opacity-50" />
                    <p>{t('noPdf')}</p>
                    {!invoice.imported_from_pdf && <p className="text-xs mt-1">{t('createdManually')}</p>}
                  </div>
                )}
              </div>

              {/* Right column: Form fields */}
              <fieldset disabled={saving || converting || contentLoading || contentError} className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
                <div className="space-y-1">
                  <Label htmlFor="invoice_number">{t('invoiceNumber')}</Label>
                  <Input
                    id="invoice_number"
                    type="number"
                    placeholder="0"
                    value={invoiceNumberStr}
                    onChange={(e) => {
                      setInvoiceNumberStr(e.target.value)
                      setFormData({ ...formData, invoice_number: parseInt(e.target.value) || 0 })
                    }}
                  />
                </div>

                <div className="space-y-1 min-w-0">
                  <Label htmlFor="client_id">{t('customer')}</Label>
                  <Select
                    value={formData.client_id}
                    onValueChange={(value) => setFormData({ ...formData, client_id: value })}
                  >
                    <SelectTrigger id="client_id" className="w-full min-w-0 truncate">
                      <SelectValue placeholder={t('selectClient')} />
                    </SelectTrigger>
                    <SelectContent>
                      {selectableClients(clients, [formData.client_id, invoice.client_id]).map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="invoice_date">{t('invoiceDate')}</Label>
                  <Input
                    id="invoice_date"
                    type="date"
                    value={formData.invoice_date}
                    onChange={(e) => setFormData({ ...formData, invoice_date: e.target.value })}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="due_date">{t('dueDate')}</Label>
                  <Input
                    id="due_date"
                    type="date"
                    value={formData.due_date}
                    onChange={(e) => setFormData({ ...formData, due_date: e.target.value })}
                  />
                </div>

                <div className="sm:col-span-2 space-y-3 border-t pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label>{t('invoiceLines')}</Label>
                    <Button type="button" size="sm" variant="outline" onClick={() => changeLines([...editLines,{description:'',amount:'',vat_rate:'0',is_vat_exempt:false}])}>{t('row')}</Button>
                  </div>
                  {contentLoading && <p role="status">{tc('loading')}</p>}
                  {contentError && <p role="alert">{t('editLoadError')}</p>}
                  <div aria-hidden="true" className="hidden md:grid grid-cols-[minmax(0,1fr)_100px_90px_36px] gap-2 text-xs text-muted-foreground">
                    <span>{t('description')}</span><span>{t('amount')} · {formData.currency}</span><span>{t('vatRate')}</span><span />
                  </div>
                  {editLines.map((line,index) => <div key={line.id || `new-${index}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_44px] md:grid-cols-[minmax(0,1fr)_100px_90px_36px] items-end gap-2">
                    <Input className="col-span-3 md:col-span-1" aria-label={`${t('description')} ${index+1}`} value={line.description} onChange={event => changeLines(editLines.map((row,i)=>i===index?{...row,description:event.target.value}:row))}/>
                    <label className="space-y-1 text-xs text-muted-foreground"><span className="md:sr-only">{t('amount')} · {formData.currency}</span><Input type="number" step="0.01" aria-label={`${t('amount')} ${index+1}`} value={line.amount} onChange={event => changeLines(editLines.map((row,i)=>i===index?{...row,amount:event.target.value}:row))}/></label>
                    <label className="space-y-1 text-xs text-muted-foreground"><span className="md:sr-only">{t('vatRate')}</span><Input type="number" step="any" min="0" max="100" aria-label={`${t('vatRate')} ${index+1}`} value={line.vat_rate} onChange={event => changeLines(editLines.map((row,i)=>i===index?{...row,vat_rate:event.target.value,is_vat_exempt:false}:row))}/></label>
                    <Button type="button" size="icon" variant="ghost" className="w-[44px] md:w-9" aria-label={`${tc('delete')} ${index+1}`} onClick={()=>changeLines(editLines.filter((_,i)=>i!==index))}><Trash2 className="size-4"/></Button>
                    {line.is_vat_exempt && <p className="col-span-3 text-xs text-muted-foreground">{t('editExemptLine')}</p>}
                  </div>)}
                  {overrideTotals && <div className="rounded-lg border p-3 text-sm space-y-2">
                    <p>{t('correctedTotalsNotice')}</p>
                    {editLines.length>0 && <Button type="button" variant="outline" size="sm" onClick={()=>{setOverrideTotals(false);applyCalculatedTotals(editLines)}}>{t('useLineTotals')}</Button>}
                  </div>}
                  <Label>{t('invoiceMessage')}</Label>
                  <Textarea value={extra.notes} onChange={event=>{setDirty(true);setExtra({...extra,notes:event.target.value})}}/>
                  <Label>{t('yourReference')}</Label>
                  <Input value={extra.reference_person_override} onChange={event=>{setDirty(true);setExtra({...extra,reference_person_override:event.target.value})}}/>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="subtotal">{t('netAmount')}</Label>
                  <div className="flex gap-2">
                    <Input
                      id="subtotal"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0"
                      className="flex-1"
                      value={subtotalStr}
                      onChange={(e) => {
                        setOverrideTotals(true)
                        setSubtotalStr(e.target.value)
                        const subtotal = parseFloat(e.target.value) || 0
                        // Mixed VAT: keep the existing VAT amount (can't derive from
                        // one rate); otherwise recompute from the single rate.
                        const vat_amount = hasMixedVat
                          ? formData.vat_amount
                          : round2((subtotal * formData.vat_rate) / 100)
                        const total = round2(subtotal + vat_amount)
                        setVatAmountStr(String(vat_amount))
                        setTotalStr(String(total))
                        setFormData({ ...formData, subtotal, vat_amount, total })
                      }}
                    />
                    <Select
                      value={formData.currency}
                      onValueChange={changeCurrency}
                    >
                      <SelectTrigger className="w-[90px]" aria-label={tc('currency')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {hasMixedVat ? (
                  <div className="space-y-1">
                    <Label>{t('vatRate')}</Label>
                    <p className="text-xs text-muted-foreground">{t('mixedVatHint')}</p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <Label htmlFor="vat_rate">{t('vatRate')}</Label>
                    <Select
                      value={formData.vat_rate.toString()}
                      onValueChange={(value) => {
                        setOverrideTotals(true)
                        const vat_rate = parseInt(value)
                        const vat_amount = round2((formData.subtotal * vat_rate) / 100)
                        const total = round2(formData.subtotal + vat_amount)
                        setVatAmountStr(String(vat_amount))
                        setTotalStr(String(total))
                        setFormData({ ...formData, vat_rate, vat_amount, total })
                      }}
                    >
                      <SelectTrigger id="vat_rate" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">0%</SelectItem>
                        <SelectItem value="6">6%</SelectItem>
                        <SelectItem value="25">25%</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="space-y-1">
                  <Label htmlFor="vat_amount">{t('vatAmount')}</Label>
                  <Input
                    id="vat_amount"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0"
                    value={vatAmountStr}
                    onChange={(e) => {
                      setOverrideTotals(true)
                        setVatAmountStr(e.target.value)
                      const vat_amount = parseFloat(e.target.value) || 0
                      const total = round2(formData.subtotal + vat_amount)
                      setTotalStr(String(total))
                      setFormData({ ...formData, vat_amount, total })
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="total">{t('totalAmount')}</Label>
                  <Input
                    id="total"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0"
                    value={totalStr}
                    onChange={(e) => {
                      setOverrideTotals(true)
                        setTotalStr(e.target.value)
                      // Derive net + VAT from the total so they can never diverge.
                      // Mixed VAT: keep the net and put the delta in VAT (can't
                      // split by a single rate); otherwise back out net from rate.
                      const total = parseFloat(e.target.value) || 0
                      const subtotal = hasMixedVat ? formData.subtotal : round2(total / (1 + formData.vat_rate / 100))
                      const vat_amount = round2(total - subtotal)
                      setSubtotalStr(String(subtotal))
                      setVatAmountStr(String(vat_amount))
                      setFormData({ ...formData, total, subtotal, vat_amount })
                    }}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="status">Status</Label>
                  <Select
                    value={formData.status}
                    onValueChange={(value) => setFormData({ ...formData, status: value })}
                  >
                    <SelectTrigger id="status" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {statuses.map((s) => (
                        <SelectItem key={s.value} value={s.value}>
                          {s.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {formData.status === 'paid' && (
                  <div className="space-y-1">
                    <Label htmlFor="paid_date">{t('paidDate')}</Label>
                    <Input
                      id="paid_date"
                      type="date"
                      value={formData.paid_date}
                      onChange={(e) => setFormData({ ...formData, paid_date: e.target.value })}
                    />
                  </div>
                )}
                <details className="sm:col-span-2 rounded-lg border p-3">
                  <summary className="min-h-[44px] content-center cursor-pointer font-medium">{t('previewCurrentInvoice')}</summary>
                  <p className="text-sm text-muted-foreground mb-3">{t('previewCurrentHint')}</p>
                  {(contentLoading || previewClientLoading) ? <p role="status">{tc('loading')}</p>
                    : (contentError || previewClientError || !previewCompany || !previewClient || previewClient.id !== formData.client_id) ? <p role="alert">{t('editLoadError')}</p>
                    : <div className="flex justify-center"><InvoicePreview
                      company={previewCompany} client={previewClient} invoiceNumber={formData.invoice_number}
                      invoiceDate={formData.invoice_date} dueDate={formData.due_date}
                      lines={editLines.map(line=>({description:line.description,amount:Number(line.amount)||0,vat_rate:line.is_vat_exempt?0:Number(line.vat_rate)||0}))}
                      subtotal={formData.subtotal} vatAmount={formData.vat_amount} total={formData.total} primaryVatRate={formData.vat_rate}
                      referencePerson={extra.reference_person_override || previewClient.reference_person || ''} notes={extra.notes} reverseCharge={extra.reverse_charge}
                      locale={previewClient.invoice_language || undefined} currency={formData.currency}
                    /></div>}
                </details>
              </fieldset>
            </div>
          </div>

          <DialogFooter className="flex-row items-center justify-between sm:justify-between pt-3 border-t">
            <Button
              variant="ghost"
              className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
              onClick={() => setDeleteConfirmOpen(true)}
              disabled={saving || deleting || converting}
            >
              <Trash2 className="h-4 w-4 mr-1" />
              {tc('delete')}
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => requestClose(false)} disabled={saving || deleting || converting}>
                {tc('cancel')}
              </Button>
              <Button onClick={handleSave} disabled={saving || converting || contentLoading || contentError}>
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t('saving')}
                  </>
                ) : (
                  tc('save')
                )}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={navigationGuard.active} onOpenChange={next => { if (!next) navigationGuard.reject() }}
        title={t('discardEditTitle')} description={t(saving || converting || deleting ? 'invoiceOperationInProgress' : 'discardEditDescription')}
        confirmLabel={t('discardEdit')} cancelLabel={t('keepEditingInvoice')}
        confirmDisabled={saving || converting || deleting} onConfirm={navigationGuard.accept} />
      <ConfirmDialog open={discardOpen} onOpenChange={setDiscardOpen}
        title={t('discardEditTitle')} description={t('discardEditDescription')}
        confirmLabel={t('discardEdit')} cancelLabel={t('keepEditingInvoice')}
        confirmDisabled={saving || deleting || converting}
        onConfirm={() => { setDirty(false); setDiscardOpen(false); onOpenChange(false) }} />
      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title={t('deleteInvoice')}
        description={t('deleteInvoiceConfirm', { number: invoice.invoice_number })}
        confirmLabel={deleting ? t('deleting') : tc('delete')}
        variant="destructive"
        onConfirm={handleDelete}
      />
    </>
  )
}
