import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/types/supabase'

export async function loadEmailAttachments(urls: unknown, storageOrigin: string | undefined, client?: SupabaseClient<Database>) {
  if (urls === undefined || urls === null) return []
  if (!Array.isArray(urls) || urls.some(url => typeof url !== 'string')) {
    throw new Error('Invalid attachment selection. Nothing was sent.')
  }
  const attachments: { filename: string; content: Buffer; contentType: string }[] = []
  const limit = 10 * 1024 * 1024
  for (const [index, raw] of urls.entries()) {
    try {
      const url = new URL(raw)
      if (!storageOrigin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.origin !== new URL(storageOrigin).origin) throw new Error('Untrusted attachment')
      let downloadUrl = url.toString()
      if (client) {
        const object = url.pathname.match(/^\/storage\/v1\/object\/(?:public|sign)\/(expenses|gig-attachments)\/(.+)$/)
        if (!object) throw new Error('Unsupported attachment location')
        const signed = await client.storage.from(object[1]).createSignedUrl(decodeURIComponent(object[2]), 60)
        if (signed.error || !signed.data?.signedUrl) throw new Error('Attachment access unavailable')
        if (new URL(signed.data.signedUrl).origin !== url.origin) throw new Error('Unexpected attachment origin')
        downloadUrl = signed.data.signedUrl
      }
      const response = await fetch(downloadUrl, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
      if (!response.ok || !response.body) throw new Error('Attachment unavailable')
      if (Number(response.headers.get('content-length')) > limit) {
        await response.body.cancel()
        throw new Error('Attachment exceeds 10 MB')
      }
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        for (;;) {
          const part = await reader.read()
          if (part.done) break
          size += part.value.byteLength
          if (size > limit) {
            await reader.cancel()
            throw new Error('Attachment exceeds 10 MB')
          }
          chunks.push(part.value)
        }
      } finally { reader.releaseLock() }
      if (!size) throw new Error('Attachment is empty')
      const contentType = response.headers.get('content-type') || 'application/octet-stream'
      const extension = contentType.includes('pdf') ? 'pdf' : contentType.includes('png') ? 'png' : 'jpg'
      attachments.push({ filename: `Kvitto-${index + 1}.${extension}`, content: Buffer.concat(chunks), contentType })
    } catch {
      throw new Error(`Selected attachment ${index + 1} could not be loaded or exceeds 10 MB. Nothing was sent. Retry or remove it from the selection.`)
    }
  }
  return attachments
}
