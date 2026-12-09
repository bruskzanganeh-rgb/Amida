import { offlineDocument } from '@/lib/offline-document'

/** No root layout, account data, external assets or authentication required. */
export function GET() {
  return new Response(offlineDocument, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
  })
}
