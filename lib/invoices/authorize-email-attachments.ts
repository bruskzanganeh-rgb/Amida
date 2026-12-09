import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/supabase'

/** Use the caller's RLS client, never the service client, to authorize the selection. */
export async function authorizeEmailAttachments(
  client: SupabaseClient<Database>, invoice: { id: string; gig_id: string | null }, urls: unknown,
) {
  if (urls === undefined || urls === null || (Array.isArray(urls) && urls.length === 0)) return
  const unavailable = () => new Error('A selected attachment is unavailable for this invoice. Nothing was sent.')
  if (!Array.isArray(urls) || urls.some(url => typeof url !== 'string')) throw unavailable()
  const links = await client.from('invoice_gigs').select('gig_id').eq('invoice_id', invoice.id)
  if (links.error || !Array.isArray(links.data)) throw unavailable()
  const gigIds = [...new Set([...links.data.map(link => link.gig_id), ...(invoice.gig_id ? [invoice.gig_id] : [])])]
  if (!gigIds.length) throw unavailable()
  const documentPaths = new Map<string, string>()
  for (const raw of urls) {
    try {
      const path = new URL(raw).pathname.match(/^\/storage\/v1\/object\/(?:sign|public)\/gig-attachments\/(.+)$/)?.[1]
      if (path) documentPaths.set(raw, decodeURIComponent(path))
    } catch { throw unavailable() }
  }
  const receipts = await client.from('expenses').select('attachment_url')
    .in('gig_id', gigIds).in('attachment_url', urls)
  if (receipts.error || !Array.isArray(receipts.data)) throw unavailable()
  const allowed = new Set(receipts.data.map(receipt => receipt.attachment_url))
  if (documentPaths.size) {
    const docs = await client.from('gig_attachments').select('file_path')
      .in('gig_id', gigIds).eq('category', 'invoice_doc').in('file_path', [...documentPaths.values()])
    if (docs.error || !Array.isArray(docs.data)) throw unavailable()
    const readablePaths = new Set(docs.data.map(doc => doc.file_path))
    for (const [url, path] of documentPaths) if (readablePaths.has(path)) allowed.add(url)
  }
  if (urls.some(url => !allowed.has(url))) throw unavailable()
}
