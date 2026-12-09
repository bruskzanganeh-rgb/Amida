import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/types/supabase'
import type { CreateEmailOptions, Resend } from 'resend'

// Persist strings, including base64 attachment contents, rather than Buffers.
export type MailSnapshot = {
  from: string; to: string[]; subject: string; text: string
  html?: string; replyTo?: string; bcc?: string
  tags?: {name:string;value:string}[]
  attachments: { filename: string; content: string; contentType: string }[]
}
type Dispatch = { id: string; payload: MailSnapshot; state: string; provider_message_id: string | null }
export type DispatchOutcome =
  | { status: 'accepted'; dispatch: Dispatch; reconciliationPending: boolean; reminderNumber: number | null }
  | { status: 'busy' | 'needs_review' | 'unknown' | 'quota_exhausted' | 'storage_quota_exhausted' }

function object(value: Json | null): Record<string, Json | undefined> {
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Invalid dispatch response')
  return value
}
function snapshot(value: Json | undefined): MailSnapshot {
  const data = object(value ?? null)
  if (typeof data.from !== 'string' || typeof data.subject !== 'string' || typeof data.text !== 'string' ||
    !Array.isArray(data.to) || !data.to.length || !data.to.every(v => typeof v === 'string') ||
    !Array.isArray(data.attachments) || !data.attachments.length) throw new Error('Invalid saved email')
  for (const attachment of data.attachments) {
    const item = object(attachment)
    if (typeof item.filename !== 'string' || typeof item.content !== 'string' || typeof item.contentType !== 'string') throw new Error('Invalid saved attachment')
  }
  return data as unknown as MailSnapshot
}

/** No automatic resend. A caller retries this operation with the SAME request id
 * and input hash. The database lease and provider key cover process/network loss.
 * Accepted records bypass the provider permanently, even beyond key expiration. */
export async function dispatchInvoiceMail(options: {
  db: SupabaseClient<Database>; mailer: Pick<Resend, 'emails'>
  id: string; userId: string; invoiceId: string; kind: 'invoice' | 'reminder'
  inputHash: string; emailLimit:number; storageLimit:number; payload: MailSnapshot | null
}): Promise<DispatchOutcome> {
  const { db, mailer, id, userId, invoiceId, kind, inputHash, payload } = options
  const prepared = await db.rpc('prepare_invoice_mail_dispatch', {
    p_id: id, p_user_id: userId, p_invoice_id: invoiceId, p_kind: kind,
    p_input_hash: inputHash, p_payload: (payload ? {...payload,tags:[{name:"amida_dispatch",value:id}]} : null) as Json,
  })
  if (prepared.error) throw new Error('Email preparation could not be confirmed')
  const claim = await db.rpc('claim_invoice_mail_with_archive', { p_id: id, p_user_id: userId, p_limit: options.emailLimit, p_storage_limit: options.storageLimit })
  if (claim.error) throw new Error('Email dispatch could not be claimed')
  const result = object(claim.data)
  if (result.outcome === 'busy' || result.outcome === 'needs_review' || result.outcome === 'quota_exhausted' || result.outcome === 'storage_quota_exhausted') return { status: result.outcome }
  if (result.outcome !== 'send' && result.outcome !== 'accepted') throw new Error('Invalid dispatch outcome')
  const saved = object(result.dispatch ?? null)
  if (saved.id !== id) throw new Error('Dispatch identity mismatch')
  const original = snapshot(saved.payload)
  let providerId = typeof saved.provider_message_id === 'string' ? saved.provider_message_id : null
  if (result.outcome === 'send') {
    try {
      const delivery = await mailer.emails.send(original as CreateEmailOptions, { idempotencyKey: `amida-mail/${id}`, signal: AbortSignal.timeout(30_000) })
      if (delivery.error || !delivery.data?.id) return { status: 'unknown' }
      providerId = delivery.data.id
    } catch { return { status: 'unknown' } }
    let confirmed = false
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const accepted = await db.rpc('accept_invoice_mail_dispatch', { p_id: id, p_user_id: userId, p_provider_message_id: providerId })
        if (!accepted.error && accepted.data === true) { confirmed = true; break }
      } catch { /* Retry only the database confirmation, never the email. */ }
    }
    if (!confirmed) return { status: 'unknown' }
  }
  if (!providerId) throw new Error('Accepted dispatch has no provider confirmation')
  let reconciliationPending = true, reminderNumber: number | null = null
  try {
    const reconciled = await db.rpc('reconcile_invoice_mail_dispatch', { p_id: id, p_user_id: userId })
    if (!reconciled.error) {
      const data = object(reconciled.data)
      if (data.success === true) {
        reconciliationPending = false
        reminderNumber = typeof data.reminderNumber === 'number' ? data.reminderNumber : null
      }
    }
  } catch { /* Accepted mail must never be reported as a definite send failure. */ }
  return { status: 'accepted', dispatch: { id, payload: original, state: 'accepted', provider_message_id: providerId }, reconciliationPending, reminderNumber }
}
