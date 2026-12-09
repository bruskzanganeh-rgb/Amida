import { expect, it, vi } from 'vitest'
import { authorizeEmailAttachments } from '@/lib/invoices/authorize-email-attachments'
const receipt = 'https://storage.example/storage/v1/object/public/expenses/receipt.pdf'
const doc = 'https://storage.example/storage/v1/object/sign/gig-attachments/gig/part%201.pdf?token=test'
function client(results: Record<string, {data: unknown; error?: unknown}>) {
  const chains: Record<string, any> = {}
  const db = { from: vi.fn((table: string) => {
    const chain: any = { then: (resolve: any) => resolve(results[table]) }
    for (const method of ['select','eq','in']) chain[method] = vi.fn(() => chain)
    chains[table] = chain
    return chain
  }) }
  return { db: db as never, chains, from: db.from }
}
it('permits readable receipts and invoice documents only from linked gigs', async () => {
  const test = client({invoice_gigs:{data:[{gig_id:'linked'}]},expenses:{data:[{attachment_url:receipt}]},gig_attachments:{data:[{file_path:'gig/part 1.pdf'}]}})
  await authorizeEmailAttachments(test.db, {id:'invoice',gig_id:'legacy'}, [receipt,doc])
  expect(test.chains.expenses.in).toHaveBeenCalledWith('gig_id',['linked','legacy'])
  expect(test.chains.gig_attachments.eq).toHaveBeenCalledWith('category','invoice_doc')
  expect(test.chains.gig_attachments.in).toHaveBeenCalledWith('file_path',['gig/part 1.pdf'])
})
it('rejects a URL hidden by RLS or absent from invoice-linked records', async () => {
  const test = client({invoice_gigs:{data:[{gig_id:'linked'}]},expenses:{data:[]}})
  await expect(authorizeEmailAttachments(test.db,{id:'invoice',gig_id:null},[receipt])).rejects.toThrow('Nothing was sent')
})
it('rejects an unreadable document even if the caller has its signed URL', async () => {
  const test = client({invoice_gigs:{data:[{gig_id:'linked'}]},expenses:{data:[]},gig_attachments:{data:[]}})
  await expect(authorizeEmailAttachments(test.db,{id:'invoice',gig_id:null},[doc])).rejects.toThrow('Nothing was sent')
})
it('fails closed on a history read error', async () => {
  const test = client({invoice_gigs:{data:null,error:{message:'unavailable'}}})
  await expect(authorizeEmailAttachments(test.db,{id:'invoice',gig_id:null},[receipt])).rejects.toThrow('Nothing was sent')
  expect(test.from).toHaveBeenCalledTimes(1)
})
it('does not require linked gigs when no attachment was selected', async () => {
  const test = client({})
  await authorizeEmailAttachments(test.db,{id:'invoice',gig_id:null},[])
  expect(test.from).not.toHaveBeenCalled()
})
