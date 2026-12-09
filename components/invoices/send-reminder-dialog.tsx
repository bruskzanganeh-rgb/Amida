'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { reminderEmail, emailLang, paymentLine } from '@/lib/invoice-email-templates'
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
import { Loader2, Bell, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { differenceInDays } from 'date-fns'

type Invoice = {
  id: string
  invoice_number: number
  invoice_date: string
  due_date: string
  total: number
  currency?: string | null
  client: { name: string; email?: string | null; invoice_language?: string | null }
}

type SendReminderDialogProps = {
  invoice: Invoice | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess: () => void
  reminderCount: number
}

export function SendReminderDialog({ invoice, open, onOpenChange, onSuccess, reminderCount }: SendReminderDialogProps) {
  const t = useTranslations('invoice')
  const tr = useTranslations('invoice.reminder')
  const tc = useTranslations('common')
  const [sending, setSending] = useState(false)
  const [email, setEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const mailRequest = useMailRequest(open,invoice?.id,'reminder')
  const supabase = createClient()

  const daysOverdue = invoice ? differenceInDays(new Date(), new Date(invoice.due_date)) : 0

  async function loadCompanyAndPrefill() {
    if (!invoice) return

    const { data: membership } = await supabase.from('company_members').select('company_id').limit(1).single()

    let comp: {
      company_name: string | null
      bankgiro: string | null
      bank_account: string | null
      iban: string | null
    } | null = null
    if (membership) {
      const { data } = await supabase
        .from('companies')
        .select('company_name, bankgiro, bank_account, iban')
        .eq('id', membership.company_id)
        .single()
      comp = data
    }
    const lang = emailLang(invoice.client.invoice_language)

    setEmail(invoice.client.email || '')

    const { subject, body } = reminderEmail({
      lang,
      number: invoice.invoice_number,
      total: invoice.total,
      currency: invoice.currency,
      dueDate: invoice.due_date,
      company: comp?.company_name || '',
      daysOverdue,
      paymentLine: comp ? paymentLine(comp, lang) : null,
    })
    setSubject(subject)
    setMessage(body)
  }


  useEffect(() => {
    if (open && invoice) {
      loadCompanyAndPrefill()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadCompanyAndPrefill uses invoice (already in deps); only re-run when dialog opens
  }, [open, invoice])

  async function handleSend() {
    if (!invoice || (!email && !mailRequest.pending)) {
      toast.warning(t('enterEmail'))
      return
    }

    if (!mailRequest.ready || sending) return
    setSending(true)
    let awaitingDelivery = false
    let identity: {requestId:string;resume:boolean} | null = null
    try {
      identity = mailRequest.begin()
      awaitingDelivery = true
      const response = await fetch('/api/invoices/send-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...identity,
          invoiceId: invoice.id,
          to: email,
          subject,
          message,
        }),
      })

      const result = await readJsonSafe<{ success?: boolean; error?: string; deliveryState?: string; deliveryUnknown?: boolean; archivePending?: boolean; notStarted?: boolean; reminderHistoryPending?: boolean }>(response)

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
        throw new Error(result?.error || tr('couldNotSend'))
      }

      if (!result.archivePending && !result.reminderHistoryPending) mailRequest.clear(identity.requestId)
      if (result.archivePending) toast.warning(t('archivePending'), { duration: 12000 })
      else if (result.reminderHistoryPending) {
        toast.warning(tr('reminderHistoryPending'), { duration: 12000 })
      } else {
        toast.success(tr('reminderSent'))
      }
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

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!sending) onOpenChange(next) }}>
      <DialogContent className="sm:max-w-[600px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            {tr('sendReminderTitle')} - {t('invoice')} #{invoice?.invoice_number}
          </DialogTitle>
          <DialogDescription>
            {tr('reminderNumber', { count: reminderCount + 1 })} · {tr('daysOverdue', { days: daysOverdue })}
          </DialogDescription>
        </DialogHeader>

        {mailRequest.error && <p role="alert">{t('requestStorageUnavailable')}</p>}
        {mailRequest.reviewId && <MailReviewNotice requestId={mailRequest.reviewId} />}
        {mailRequest.pending && !mailRequest.reviewId && <p role="status" className="rounded-lg border p-4 text-sm">{t('previousSendPending')}</p>}
        <fieldset hidden={mailRequest.pending} disabled={sending} className="space-y-4 py-4">
          {/* Email address */}
          <div className="space-y-2">
            <Label htmlFor="reminder-email">{t('to')}</Label>
            <Input
              className="h-11 md:h-9 text-[16px] md:text-sm"
              id="reminder-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
            />
          </div>

          {/* Subject */}
          <div className="space-y-2">
            <Label htmlFor="reminder-subject">{t('subject')}</Label>
            <Input className="h-11 md:h-9 text-[16px] md:text-sm" id="reminder-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>

          {/* Message */}
          <div className="space-y-2">
            <Label htmlFor="reminder-message">{t('message')}</Label>
            <Textarea className="text-[16px] md:text-sm" id="reminder-message" value={message} onChange={(e) => setMessage(e.target.value)} rows={8} />
          </div>

          {/* Invoice PDF attachment indicator */}
          <div className="p-3 rounded-lg border bg-gray-50 dark:bg-gray-900">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-blue-600" />
              <span className="text-sm font-medium">
                {t('invoice')} #{invoice?.invoice_number}.pdf
              </span>
              <span className="text-xs text-muted-foreground">{t('attachedAutomatically')}</span>
            </div>
          </div>
        </fieldset>

        <DialogFooter className="flex-col items-stretch gap-2 sm:flex-col">
          <div className="flex flex-col-reverse justify-end gap-2 sm:flex-row">
            <Button className="h-11 md:h-9" variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
              {tc('cancel')}
            </Button>
            <Button className="h-11 md:h-9" onClick={handleSend} disabled={!mailRequest.ready || sending || (!mailRequest.pending && !email)}>
              {sending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {tr('sendingReminder')}
                </>
              ) : (
                <>
                  <Bell className="mr-2 h-4 w-4" />
                  {mailRequest.pending ? t('checkPreviousSend') : tr('sendReminder')}
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
