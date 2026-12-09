import { emailSendCeiling, checkStorageQuota } from '@/lib/usage'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/supabase'
import { dispatchInvoiceMail, type MailSnapshot } from './dispatch-mail'
import { invoiceMailer } from './mailer'

export function mailInputHash(to: string, subject: string, message: string, urls: string[] = []) {
  // Signed URL tokens change on reopening; the underlying authorized file does not.
  const files = urls.map(value => { const url = new URL(value); return url.origin + url.pathname })
  return createHash('sha256').update(JSON.stringify({ to, subject, message, files })).digest('hex')
}
export async function findMailRequest(db: SupabaseClient<Database>, id: string, userId: string, invoiceId: string, kind: 'invoice'|'reminder') {
  const result = await db.rpc('find_invoice_mail_dispatch', { p_id:id, p_user_id:userId, p_invoice_id:invoiceId, p_kind:kind })
  if (result.error) throw new Error('Previous email could not be checked. Nothing new was sent.')
  if (result.data === null) return null
  if (typeof result.data !== 'object' || Array.isArray(result.data) || typeof result.data.input_hash !== 'string') throw new Error('Invalid previous email record')
  return { inputHash: result.data.input_hash }
}

export async function deliverMailRequest(options: {
  db: SupabaseClient<Database>; id:string; userId:string; invoiceId:string
  kind:'invoice'|'reminder'; inputHash:string; payload:MailSnapshot|null
}) {
  const { db, id, userId, invoiceId, kind } = options
  const configResult = await db.from('platform_config').select('key, value').in('key',['resend_api_key'])
  if (configResult.error) throw new Error('Email configuration unavailable')
  const apiKey = configResult.data?.find(row=>row.key==='resend_api_key')?.value
  const {limitBytes} = await checkStorageQuota(userId)
  const result = await dispatchInvoiceMail({ ...options, emailLimit: await emailSendCeiling(userId,db), storageLimit: limitBytes === Infinity ? 0 : limitBytes, mailer: invoiceMailer(apiKey) })
  if (result.status === 'storage_quota_exhausted') return {status:403,body:{success:false,notStarted:true,error:'Storage limit reached. No email was sent. Free up storage or upgrade your plan.',requestId:id}}
  if (result.status === 'quota_exhausted') return {status:403,body:{success:false,notStarted:true,error:'Email limit reached. No email was sent.',requestId:id}}
  if (result.status !== 'accepted') return {
    status: result.status === 'busy' ? 409 : 502,
    body: { success:false, deliveryUnknown:true, deliveryState:result.status, requestId:id },
  }
  let archivePending = true
  if (!result.reconciliationPending) {
    try {
      const pdf = result.dispatch.payload.attachments[0]
      if (pdf.contentType !== 'application/pdf') throw new Error('Invoice PDF missing')
      const bytes = Buffer.from(pdf.content,'base64')
      if (!bytes.length) throw new Error('Invoice PDF empty')
      const path = `invoices/${invoiceId}/dispatch-${id}.pdf`
      const bucket = db.storage.from('expenses')
      // Unique immutable path: a lost upload response is resolved by reading back.
      await bucket.upload(path,bytes,{contentType:'application/pdf',upsert:false})
      const stored = await bucket.download(path)
      if (stored.error || !stored.data || !Buffer.from(await stored.data.arrayBuffer()).equals(bytes)) throw new Error('PDF archive unconfirmed')
      const completed = await db.rpc('complete_invoice_mail_archive',{p_id:id,p_user_id:userId})
      archivePending = !!completed.error || completed.data !== true
    } catch { /* Delivery succeeded. Recovery retries only archive/registration. */ }
  }
  return { status:200, body: {
    success:true, requestId:id, archivePending,
    usageTrackingPending:result.reconciliationPending,
    invoiceUpdatePending:kind==='invoice' && result.reconciliationPending,
    reminderHistoryPending:kind==='reminder' && result.reconciliationPending,
    reminderNumber:result.reminderNumber,
  } }
}
