'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { categoryLabel } from '@/lib/expenses/categories'
import { createClient } from '@/lib/supabase/client'
import { MailReviewNotice } from './mail-review-notice'
import { useMailRequest } from '@/lib/invoices/use-mail-request'
import { readJsonSafe } from '@/lib/http'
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
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Loader2, Mail, Receipt, FileText, ExternalLink, FileCheck } from 'lucide-react'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { parseLocalDate } from '@/lib/dates'
import { useDateLocale } from '@/lib/hooks/use-date-locale'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { getSignedUrl, type GigAttachment } from '@/lib/supabase/storage'
import { useCompany } from '@/lib/hooks/use-company'
import { currencyTotals } from '@/lib/currency/totals'
import { invoiceEmail, emailLang } from '@/lib/invoice-email-templates'

type Expense = {
  id: string
  date: string
  supplier: string
  amount: number
  currency: string | null
  amount_base: number | null
  category: string | null
  attachment_url: string | null
}

type InvoiceDoc = GigAttachment

type Invoice = {
  id: string
  invoice_number: number
  invoice_date: string
  due_date: string
  total: number
  currency: string | null
  gig_id: string | null
  client: { name: string; email?: string | null; invoice_language?: string | null }
}

type SendInvoiceDialogProps = {
  invoice: Invoice | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
}

export function SendInvoiceDialog({ invoice, open, onOpenChange, onSuccess }: SendInvoiceDialogProps) {
  const t = useTranslations('invoice')
  const tc = useTranslations('common')
  const te = useTranslations('expense')
  const dateLocale = useDateLocale()
  const formatLocale = useFormatLocale()
  const { company } = useCompany()
  const attachmentRequest = useRef(0)
  const invalidateAttachments = useCallback(() => { attachmentRequest.current++ }, [])
  const [attachmentsFor, setAttachmentsFor] = useState<string | null>(null)
  const [attachmentError, setAttachmentError] = useState(false)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [receipts, setReceipts] = useState<Expense[]>([])
  const [invoiceDocs, setInvoiceDocs] = useState<InvoiceDoc[]>([])
  const [selectedReceipts, setSelectedReceipts] = useState<string[]>([])
  const [selectedDocs, setSelectedDocs] = useState<string[]>([])
  const [email, setEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const mailRequest = useMailRequest(open,invoice?.id,'invoice')
  const supabase = createClient()

  useEffect(() => {
    if (open && invoice) {
      loadAttachments()
      setEmail(invoice.client.email || '')
      const { subject, body } = invoiceEmail({
        lang: emailLang(invoice.client.invoice_language),
        number: invoice.invoice_number,
        total: invoice.total,
        currency: invoice.currency,
        dueDate: invoice.due_date,
        company: company?.company_name || '',
      })
      setSubject(subject)
      setMessage(body)
      setSelectedReceipts([]) // Reset selection
      setSelectedDocs([])
    }
    return invalidateAttachments
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadAttachments uses invoice (already in deps)
  }, [open, invoice, company, invalidateAttachments])

  async function loadAttachments() {
    const request = ++attachmentRequest.current
    setReceipts([])
    setInvoiceDocs([])
    setSelectedReceipts([])
    setSelectedDocs([])
    setAttachmentsFor(null)
    setAttachmentError(false)
    if (!invoice) return
    setLoading(true)
    try {
      const { data: linkedGigs, error } = await supabase.from('invoice_gigs').select('gig_id').eq('invoice_id', invoice.id)
      if (request !== attachmentRequest.current) return
      if (error) throw error
      const gigIds = (linkedGigs || []).map((g: { gig_id: string }) => g.gig_id)
      if (invoice.gig_id && !gigIds.includes(invoice.gig_id)) gigIds.push(invoice.gig_id)
      if (gigIds.length) {
        const [expenses, documents] = await Promise.all([
          supabase.from('expenses').select('id, date, supplier, amount, currency, amount_base, category, attachment_url')
            .in('gig_id', gigIds).not('attachment_url', 'is', null).order('date', { ascending: false }),
          supabase.from('gig_attachments').select('*').in('gig_id', gigIds).eq('category', 'invoice_doc')
            .order('uploaded_at', { ascending: false }),
        ])
        if (request !== attachmentRequest.current) return
        if (expenses.error || documents.error) throw expenses.error || documents.error
        setReceipts(expenses.data || [])
        setInvoiceDocs((documents.data || []) as unknown as InvoiceDoc[])
      }
      setAttachmentsFor(invoice.id)
    } catch {
      if (request === attachmentRequest.current) setAttachmentError(true)
    } finally {
      if (request === attachmentRequest.current) setLoading(false)
    }
  }

  function toggleReceipt(receiptId: string) {
    setSelectedReceipts((prev) =>
      prev.includes(receiptId) ? prev.filter((id) => id !== receiptId) : [...prev, receiptId],
    )
  }

  function toggleDoc(docId: string) {
    setSelectedDocs((prev) => (prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]))
  }

  function selectAllReceipts() {
    if (selectedReceipts.length === receipts.length) {
      setSelectedReceipts([])
    } else {
      setSelectedReceipts(receipts.map((r) => r.id))
    }
  }

  function selectAllDocs() {
    if (selectedDocs.length === invoiceDocs.length) {
      setSelectedDocs([])
    } else {
      setSelectedDocs(invoiceDocs.map((d) => d.id))
    }
  }

  async function handleSend() {
    if (!invoice || (!email && !mailRequest.pending)) {
      toast.warning(t('enterEmail'))
      return
    }

    if (!mailRequest.ready || sending || (!mailRequest.pending && (loading || attachmentError || attachmentsFor !== invoice.id))) return
    setSending(true)
    let awaitingDelivery = false
    let identity: {requestId:string;resume:boolean} | null = null
    try {
      // Get selected receipt URLs
      const receiptUrls = receipts
        .filter((r) => selectedReceipts.includes(r.id))
        .map((r) => r.attachment_url)
        .filter(Boolean) as string[]

      // Get signed URLs for selected invoice documents
      const docUrls: string[] = []
      for (const doc of (mailRequest.pending ? [] : invoiceDocs).filter((d) => selectedDocs.includes(d.id))) {
        const signedUrl = await getSignedUrl(doc.file_path)
        if (!signedUrl) throw new Error(t('attachmentLoadFailed'))
        docUrls.push(signedUrl)
      }

      const attachmentUrls = [...receiptUrls, ...docUrls]

      identity = mailRequest.begin()
      awaitingDelivery = true
      const response = await fetch('/api/invoices/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...identity,
          invoiceId: invoice.id,
          to: email,
          subject,
          message,
          attachmentUrls,
        }),
      })

      const result = await readJsonSafe<{ success?: boolean; error?: string; deliveryState?: string; deliveryUnknown?: boolean; archivePending?: boolean; notStarted?: boolean; invoiceUpdatePending?: boolean }>(response)

      if (result?.deliveryState === "needs_review") {
        awaitingDelivery = false
        mailRequest.markReview(identity.requestId)
        return
      }
      if (!result || result.deliveryUnknown || (response.ok && result.success !== true)) {
        toast.warning(t('deliveryUnknown'), { duration: 20000 })
        onOpenChange(false)
        return
      }
      awaitingDelivery = false

      if (!response.ok || !result) {
        // An unavailable journal or rate-limited retry must retain its identity.
        if (result?.notStarted || (!identity.resume && [400,403].includes(response.status))) mailRequest.clear(identity.requestId)
        throw new Error(result?.error || t('couldNotSendEmail'))
      }

      if (!result.archivePending && !result.invoiceUpdatePending) mailRequest.clear(identity.requestId)
      if (result.archivePending) toast.warning(t('archivePending'), { duration: 12000 })
      else if (result.invoiceUpdatePending) toast.warning(t('invoiceSentStatusPending'), { duration: 12000 })
      else toast.success(t('invoiceSent'))
      onSuccess()
      onOpenChange(false)
    } catch (err) {
      if (awaitingDelivery) {
        toast.warning(t('deliveryUnknown'), { duration: 20000 })
        onOpenChange(false)
      } else toast.error(err instanceof Error ? err.message : t('errorOccurred'))
    } finally {
      setSending(false)
    }
  }

  const selectedTotals = currencyTotals(receipts.filter((r) => selectedReceipts.includes(r.id)))

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!sending) onOpenChange(next) }}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            {t('sendInvoiceTitle', { number: invoice?.invoice_number ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('sendViaEmailDesc')}</DialogDescription>
        </DialogHeader>

        {mailRequest.error && <p role="alert">{t('requestStorageUnavailable')}</p>}
        {mailRequest.reviewId && <MailReviewNotice requestId={mailRequest.reviewId} />}
        {mailRequest.pending && !mailRequest.reviewId && <p role="status" className="rounded-lg border p-4 text-sm">{t('previousSendPending')}</p>}
        <fieldset hidden={mailRequest.pending} disabled={sending} className="space-y-4 py-4">
          {attachmentError && (
            <div role="alert" className="space-y-2 rounded-lg border p-3">
              <p>{t('attachmentLoadFailed')}</p>
              <Button type="button" variant="outline" onClick={loadAttachments}>{t('retryAttachments')}</Button>
            </div>
          )}
          {/* Email address */}
          <div className="space-y-2">
            <Label htmlFor="email">{t('to')}</Label>
            <Input
              id="email"
              className="min-h-[44px] text-[16px] sm:min-h-0 sm:text-sm"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
            />
          </div>

          {/* Subject */}
          <div className="space-y-2">
            <Label htmlFor="subject">{t('subject')}</Label>
            <Input className="min-h-[44px] text-[16px] sm:min-h-0 sm:text-sm" id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>

          {/* Message */}
          <div className="space-y-2">
            <Label htmlFor="message">{t('message')}</Label>
            <Textarea className="text-[16px] sm:text-sm" id="message" value={message} onChange={(e) => setMessage(e.target.value)} rows={6} />
          </div>

          {/* Invoice PDF attachment (always included) */}
          <div className="p-3 rounded-lg border bg-gray-50 dark:bg-muted">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-blue-600" />
              <span className="text-sm font-medium">
                {t('invoice')} #{invoice?.invoice_number}.pdf
              </span>
              <span className="text-xs text-muted-foreground">{t('attachedAutomatically')}</span>
            </div>
          </div>

          {/* Invoice documents selection */}
          {invoiceDocs.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileCheck className="h-4 w-4 text-muted-foreground" />
                  <Label>{t('attachInvoiceDocs')}</Label>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={selectAllDocs} className="text-xs">
                  {selectedDocs.length === invoiceDocs.length ? t('deselectAll') : t('selectAll')}
                </Button>
              </div>

              <div className="space-y-2 border rounded-lg p-3 bg-white dark:bg-card">
                {invoiceDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center gap-3 p-2 rounded hover:bg-gray-50 dark:hover:bg-muted cursor-pointer"
                    onClick={() => toggleDoc(doc.id)}
                  >
                    <Checkbox
                      checked={selectedDocs.includes(doc.id)}
                      onCheckedChange={() => toggleDoc(doc.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                    <div className="flex-1 min-w-0">
                      <span className="font-medium text-sm truncate block">{doc.file_name}</span>
                      <p className="text-xs text-muted-foreground">
                        {doc.uploaded_at ? new Date(doc.uploaded_at).toLocaleDateString(formatLocale) : ''}
                      </p>
                    </div>
                  </div>
                ))}
                {selectedDocs.length > 0 && (
                  <div className="pt-2 border-t mt-2 text-sm text-muted-foreground">
                    {t('docsSelected', { count: selectedDocs.length })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Receipt selection */}
          {
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-muted-foreground" />
                  <Label>{t('attachReceipts')}</Label>
                </div>
                {receipts.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={selectAllReceipts} className="text-xs">
                    {selectedReceipts.length === receipts.length ? t('deselectAll') : t('selectAll')}
                  </Button>
                )}
              </div>

              {loading ? (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                </div>
              ) : receipts.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-2">{t('noReceiptsLinked')}</p>
              ) : (
                <div className="space-y-2 border rounded-lg p-3 bg-white dark:bg-card">
                  {receipts.map((receipt) => (
                    <div
                      key={receipt.id}
                      className="flex items-center gap-3 p-2 rounded hover:bg-gray-50 dark:hover:bg-muted cursor-pointer"
                      onClick={() => toggleReceipt(receipt.id)}
                    >
                      <Checkbox
                        checked={selectedReceipts.includes(receipt.id)}
                        onCheckedChange={() => toggleReceipt(receipt.id)}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm truncate">{receipt.supplier}</span>
                          {receipt.category && (
                            <span className="text-xs text-muted-foreground">
                              ({categoryLabel(receipt.category, te)})
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {format(parseLocalDate(receipt.date), 'd MMM yyyy', { locale: dateLocale })} •{' '}
                          {receipt.amount.toLocaleString(formatLocale)} {receipt.currency || '—'}
                        </p>
                      </div>
                      {receipt.attachment_url && (
                        <a
                          href={receipt.attachment_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1 rounded hover:bg-gray-200 dark:hover:bg-muted"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-blue-600" />
                        </a>
                      )}
                    </div>
                  ))}
                  {selectedReceipts.length > 0 && (
                    <div className="pt-2 border-t mt-2 text-sm text-muted-foreground">
                      {t('receiptsSelected', { count: selectedReceipts.length })}
                      <span className="ml-1">
                        {selectedTotals.map(({ amount, currency }) => `${amount.toLocaleString(formatLocale)} ${currency || '—'}`).join(' · ')}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          }
        </fieldset>

        <DialogFooter>
          <Button className="min-h-[44px] text-[14px] sm:min-h-0 sm:text-sm" variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            {tc('cancel')}
          </Button>
          <Button className="min-h-[44px] text-[14px] sm:min-h-0 sm:text-sm" onClick={handleSend} disabled={!mailRequest.ready || sending || (!mailRequest.pending && (!email || loading || attachmentError || attachmentsFor !== invoice?.id))}>
            {sending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t('sending')}
              </>
            ) : (
              <>
                <Mail className="mr-2 h-4 w-4" />
                {mailRequest.pending ? t('checkPreviousSend') : t('sendInvoice')}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
