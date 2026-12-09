// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { loadEmailAttachments } from '@/lib/invoices/email-attachments'
const origin = 'http://127.0.0.1:58321'
afterEach(() => vi.unstubAllGlobals())
it('refreshes a private object link using the caller storage permissions', async () => {
  const signedUrl = origin+'/storage/v1/object/sign/expenses/user/file.pdf?token=fresh'
  const sign = vi.fn().mockResolvedValue({data:{signedUrl},error:null})
  const client = {storage:{from:vi.fn(()=>({createSignedUrl:sign}))}}
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('pdf')))
  await loadEmailAttachments([origin+'/storage/v1/object/public/expenses/user/file.pdf'],origin,client as never)
  expect(sign).toHaveBeenCalledWith('user/file.pdf',60)
  expect(fetch).toHaveBeenCalledWith(signedUrl,expect.anything())
})
it('does not fetch a private object when the caller cannot sign it', async () => {
  const client = {storage:{from:()=>({createSignedUrl:async()=>({data:null,error:{message:'denied'}})})}}
  const fetcher = vi.fn();vi.stubGlobal('fetch',fetcher)
  await expect(loadEmailAttachments([origin+'/storage/v1/object/public/expenses/user/file.pdf'],origin,client as never)).rejects.toThrow('Nothing was sent')
  expect(fetcher).not.toHaveBeenCalled()
})
it('preserves selected attachment bytes and order', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('pdf', { headers: { 'content-type': 'application/pdf' } }))
    .mockResolvedValueOnce(new Response('image', { headers: { 'content-type': 'image/png' } })))
  const result = await loadEmailAttachments([origin+'/one', origin+'/two'], origin)
  expect(result.map(item => [item.filename, item.content.toString()])).toEqual([['Kvitto-1.pdf','pdf'],['Kvitto-2.png','image']])
  expect(fetch).toHaveBeenCalledWith(origin+'/one', expect.objectContaining({ redirect: 'error' }))
})
it.each([404, 500])('fails the selection when a file returns %s', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('error', { status })))
  await expect(loadEmailAttachments([origin+'/one'], origin)).rejects.toThrow('Nothing was sent')
})
it('does not silently accept only the first of two selected files', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('pdf')).mockRejectedValueOnce(new Error('offline')))
  await expect(loadEmailAttachments([origin+'/one', origin+'/two'], origin)).rejects.toThrow('attachment 2')
})
it('rejects foreign origins before fetching', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
  await expect(loadEmailAttachments(['https://outside.example/file'], origin)).rejects.toThrow('Nothing was sent')
  expect(fetcher).not.toHaveBeenCalled()
})
it('rejects oversized content even without a content-length header', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array(10*1024*1024+1))))
  await expect(loadEmailAttachments([origin+'/one'], origin)).rejects.toThrow('10 MB')
})
it('rejects empty attachments and malformed selections', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('')))
  await expect(loadEmailAttachments([origin+'/one'], origin)).rejects.toThrow('Nothing was sent')
  await expect(loadEmailAttachments('file', origin)).rejects.toThrow('Invalid attachment selection')
  expect(await loadEmailAttachments([], origin)).toEqual([])
})
