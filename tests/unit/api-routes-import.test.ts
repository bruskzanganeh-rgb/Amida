// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/import/read-history', () => ({ readImportHistory: (query: () => unknown) => query() }))

vi.mock('@/lib/usage',()=>({checkStorageQuota:vi.fn().mockResolvedValue({allowed:true,limitBytes:1000000})}))
vi.mock('@/lib/account-external-operation',()=>({runAccountExternalOperation:vi.fn(async (_client,_user,_kind,action)=>{
 const result=await action({reserveStorage:async()=>true,recordFile:async()=>{},confirmReceiptUpload:async()=>{},confirmDocumentUpload:async()=>{}})
 return result.value
})}))
vi.mock('@/lib/expenses/confirm-receipt-replacement',()=>({confirmReceiptReplacement:vi.fn().mockResolvedValue(false)}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(),
}))

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: vi.fn(() => ({ success: true, remaining: 10 })),
  rateLimitResponse: vi.fn(() => new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 })),
}))

vi.mock('@/lib/import/document-classifier', () => ({
  classifyDocument: vi.fn(),
}))

vi.mock('@/lib/import/client-matcher', () => ({
  matchClient: vi.fn(),
}))

vi.mock('@/lib/pdf/extractor', () => ({
  extractTextFromPDF: vi.fn(),
}))

vi.mock('@/lib/pdf/parser', () => ({
  parseInvoiceWithAI: vi.fn(),
}))

vi.mock('@/lib/currency/exchange', () => ({
  getRateServer: vi.fn().mockResolvedValue(1),
}))

import { runAccountExternalOperation } from '@/lib/account-external-operation'
import { checkStorageQuota } from '@/lib/usage'
import { getRateServer } from '@/lib/currency/exchange'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit } from '@/lib/rate-limit'
import { classifyDocument } from '@/lib/import/document-classifier'
import { matchClient } from '@/lib/import/client-matcher'
import { extractTextFromPDF } from '@/lib/pdf/extractor'
import { parseInvoiceWithAI } from '@/lib/pdf/parser'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockUser(id = 'user-1', email = 'test@test.com') {
  return { id, email }
}

function mockAuthClient(user: ReturnType<typeof mockUser> | null = mockUser()) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
    from: vi.fn(),
  }
}

function chainMock(data: unknown = null, error: unknown = null) {
  const result = { data, error }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {}
  const thenFn = (resolve: (v: unknown) => void) => resolve(result)
  const methods = ['select', 'insert', 'update', 'delete', 'eq', 'in', 'order', 'limit', 'not', 'is', 'gt']
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain)
  }
  chain.single = vi.fn().mockResolvedValue(result)
  chain.maybeSingle = vi.fn().mockResolvedValue(result)
  chain.then = thenFn
  return chain
}

// ---------------------------------------------------------------------------
// 38. import/analyze POST
// ---------------------------------------------------------------------------

describe('POST /api/import/analyze', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    // Route looks up company name for AI context; provide a no-op stub by default.
    const client = mockAuthClient()
    client.from.mockReturnValue(chainMock(null, null))
    vi.mocked(createClient).mockResolvedValue(client as never)
  })

  it('returns 429 when rate limited', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: false, remaining: 0 })

    const { POST } = await import('@/app/api/import/analyze/route')
    const formData = new FormData()
    const req = new Request('http://localhost/api/import/analyze', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(429)
  })

  it('returns 400 when no file attached', async () => {
    const { POST } = await import('@/app/api/import/analyze/route')
    const formData = new FormData()
    const req = new Request('http://localhost/api/import/analyze', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it.each(['text', 'empty'])('rejects invalid %s file before AI', async (kind) => {
    const { POST } = await import('@/app/api/import/analyze/route')
    const form = new FormData()
    form.append('file', kind === 'text' ? 'receipt.pdf' : new File([], 'empty.pdf', { type: 'application/pdf' }))
    const response = await POST(new Request('http://localhost/api/import/analyze', { method: 'POST', body: form }) as never)
    expect(response.status).toBe(400)
    expect(classifyDocument).not.toHaveBeenCalled()
  })

  it('stops analysis when company context cannot be read and excludes removed memberships', async () => {
    const client = mockAuthClient()
    const query = chainMock(null, { message: 'unavailable' })
    client.from.mockReturnValue(query)
    vi.mocked(createClient).mockResolvedValue(client as never)
    const { POST } = await import('@/app/api/import/analyze/route')
    const form = new FormData()
    form.append('file', new File(['%PDF-1.4'], 'receipt.pdf', { type: 'application/pdf' }))
    const response = await POST(new Request('http://localhost/api/import/analyze', { method: 'POST', body: form }) as never)
    expect(response.status).toBe(503)
    expect(query.is).toHaveBeenCalledWith('removed_at', null)
    expect(classifyDocument).not.toHaveBeenCalled()
  })

  it('rejects a real multipart file above 10MB before any service call', async () => {
    const { POST } = await import('@/app/api/import/analyze/route')
    const formData = new FormData()
    formData.append('file', new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.pdf', { type: 'application/pdf' }))
    const res = await POST(new Request('http://localhost/api/import/analyze', { method: 'POST', body: formData }) as never)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'File is too large. Max 10MB.' })
    expect(createClient).not.toHaveBeenCalled()
    expect(classifyDocument).not.toHaveBeenCalled()
    expect(matchClient).not.toHaveBeenCalled()
  })

  it('allows a file exactly at the 10MB limit to reach classification', async () => {
    vi.mocked(classifyDocument).mockResolvedValue({ type: 'expense', confidence: 1, data: {} } as never)
    const { POST } = await import('@/app/api/import/analyze/route')
    const formData = new FormData()
    formData.append('file', new File([new Uint8Array(10 * 1024 * 1024)], 'limit.pdf', { type: 'application/pdf' }))
    const res = await POST(new Request('http://localhost/api/import/analyze', { method: 'POST', body: formData }) as never)
    expect(res.status).toBe(200)
    expect(classifyDocument).toHaveBeenCalledOnce()
    expect(vi.mocked(classifyDocument).mock.calls[0][0].size).toBe(10 * 1024 * 1024)
  })

  it('rejects unauthenticated document classification before contacting AI', async () => {
    vi.mocked(createClient).mockResolvedValue(mockAuthClient(null) as never)
    const { POST } = await import('@/app/api/import/analyze/route')
    const formData = new FormData()
    formData.append('file', new File(['%PDF-1.4'], 'receipt.pdf', { type: 'application/pdf' }))
    const res = await POST(new Request('http://localhost/api/import/analyze', { method: 'POST', body: formData }) as never)
    expect(res.status).toBe(401)
    expect(classifyDocument).not.toHaveBeenCalled()
    expect(matchClient).not.toHaveBeenCalled()
  })

  it('returns 400 for unsupported file type', async () => {
    const { POST } = await import('@/app/api/import/analyze/route')
    const file = new File(['test'], 'test.txt', { type: 'text/plain' })
    const formData = new FormData()
    formData.append('file', file)
    const req = new Request('http://localhost/api/import/analyze', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it('analyzes expense file on happy path', async () => {
    vi.mocked(classifyDocument).mockResolvedValue({
      type: 'expense',
      confidence: 0.95,
      data: { supplier: 'Test Store', total: 100, currency: 'SEK' },
    } as never)

    const { POST } = await import('@/app/api/import/analyze/route')
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    const formData = new FormData()
    formData.append('file', blob, 'receipt.pdf')
    const req = new Request('http://localhost/api/import/analyze', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.type).toBe('expense')
    // jsdom FormData may return 'blob' instead of the filename
    expect(body.filename).toBeDefined()
  })

  it('runs client matching for invoice type', async () => {
    vi.mocked(classifyDocument).mockResolvedValue({
      type: 'invoice',
      confidence: 0.9,
      data: { clientName: 'Client A', total: 5000 },
    } as never)
    vi.mocked(matchClient).mockResolvedValue({
      id: 'cl1',
      name: 'Client A',
      score: 0.95,
    } as never)

    const { POST } = await import('@/app/api/import/analyze/route')
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    const formData = new FormData()
    formData.append('file', blob, 'invoice.pdf')
    const req = new Request('http://localhost/api/import/analyze', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.type).toBe('invoice')
    expect(body.clientMatch).toBeDefined()
    expect(matchClient).toHaveBeenCalledWith('Client A')
  })

  it('returns 500 on classifier error', async () => {
    vi.mocked(classifyDocument).mockRejectedValue(new Error('AI failed'))

    const { POST } = await import('@/app/api/import/analyze/route')
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    const formData = new FormData()
    formData.append('file', blob, 'receipt.pdf')
    const req = new Request('http://localhost/api/import/analyze', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(500)
  })
})

// ---------------------------------------------------------------------------
// 39. import/batch POST
// ---------------------------------------------------------------------------

describe('POST /api/import/batch', () => {
  it.each(['oversized','empty','unsupported'])('rejects %s file before importing any part of batch',async kind=>{
    const client=mockAuthClient();vi.mocked(createClient).mockResolvedValue(client as never)
    const {POST}=await import('@/app/api/import/batch/route')
    const form=new FormData()
    form.append('metadata',JSON.stringify(['valid','invalid'].map(id=>({id,type:'document',suggestedFilename:id+'.pdf',data:{category:'other'}}))))
    form.append('file_valid',new File(['%PDF-1.4'],'valid.pdf',{type:'application/pdf'}))
    form.append('file_invalid',new File([new Uint8Array(kind==='oversized'?10*1024*1024+1:kind==='empty'?0:1)],'invalid.pdf',{type:kind==='unsupported'?'text/plain':'application/pdf'}))
    const response=await POST(new Request('http://localhost/api/import/batch',{method:'POST',body:form}) as never)
    expect(response.status).toBe(kind==='oversized'?413:400)
    expect(client.from).not.toHaveBeenCalled()
  })

  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when not authenticated', async () => {
    const client = mockAuthClient(null)
    vi.mocked(createClient).mockResolvedValue(client as never)

    const { POST } = await import('@/app/api/import/batch/route')
    const formData = new FormData()
    formData.append('metadata', '[]')
    const req = new Request('http://localhost/api/import/batch', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(401)
  })

  it('returns 400 when metadata is missing', async () => {
    const client = mockAuthClient()
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createAdminClient).mockReturnValue({} as never)

    const { POST } = await import('@/app/api/import/batch/route')
    const formData = new FormData()
    const req = new Request('http://localhost/api/import/batch', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it('returns 400 when metadata is empty array', async () => {
    const client = mockAuthClient()
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createAdminClient).mockReturnValue({} as never)

    const { POST } = await import('@/app/api/import/batch/route')
    const formData = new FormData()
    formData.append('metadata', '[]')
    const req = new Request('http://localhost/api/import/batch', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it.each(['{','null','{}','[null]',JSON.stringify([{id:'one',type:'unknown',suggestedFilename:'a',data:{}}]),JSON.stringify([{id:'one',type:'expense',suggestedFilename:'a',data:[] }]),JSON.stringify(Array(2).fill({id:'one',type:'expense',suggestedFilename:'a',data:{}}))])('rejects malformed or ambiguous import details before reads: %s',async metadata=>{
    const client=mockAuthClient();vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createAdminClient).mockReturnValue({} as never)
    const form=new FormData();form.append('metadata',metadata)
    const {POST}=await import('@/app/api/import/batch/route')
    const response=await POST(new Request('http://localhost/api/import/batch',{method:'POST',body:form}) as never)
    expect(response.status).toBe(400);expect((await response.json()).error).toContain('Nothing was imported')
    expect(client.from).not.toHaveBeenCalled();expect(runAccountExternalOperation).not.toHaveBeenCalled()
  })

  it('rejects text masquerading as a file before reads',async()=>{
    const client=mockAuthClient();vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createAdminClient).mockReturnValue({} as never)
    const form=new FormData();form.append('metadata',JSON.stringify([{id:'one',type:'document',suggestedFilename:'a',data:{}}]));form.append('file_one','not a file')
    const {POST}=await import('@/app/api/import/batch/route')
    const response=await POST(new Request('http://localhost/api/import/batch',{method:'POST',body:form}) as never)
    expect(response.status).toBe(400);expect(client.from).not.toHaveBeenCalled()
  })

  it.each([[false,true],[true,true],[false,false]])('imports expense only after capacity and upload confirmation (%s, %s)', async (uploadFails,allowed) => {
    vi.mocked(checkStorageQuota).mockResolvedValueOnce({allowed,limitBytes:1000000,usedBytes:0,plan:'free'} as never)
    const client = mockAuthClient()
    // Route makes several prefetch queries (clients, duplicate checks across
    // tables) before the insert. Return empty results for all prefetches and
    // the inserted row for the final expense insert — table-name aware so
    // this test doesn't break when new prefetch queries are added.
    let expenseCalls = 0
    client.from.mockImplementation((table: string) => {
      if(table==='company_members')return chainMock({company_id:'company-1'},null)
      if(table==='companies')return chainMock({base_currency:'SEK'},null)
      if (table === 'expenses') {
        expenseCalls++
        // First two expense calls are prefetches (duplicate + file_size check),
        // any later call is the insert.
        if (expenseCalls > 2) { const ch=chainMock({ id: 'exp-1' }, null);ch.maybeSingle.mockResolvedValue({data:null,error:null});return ch }
      }
      return chainMock([], null)
    })
    vi.mocked(createClient).mockResolvedValue(client as never)

    const authorizeImport = vi.fn().mockResolvedValue({ error: null })
    const mockUpload = vi.fn().mockResolvedValue({ error: uploadFails?{message:'unavailable'}:null })
    const mockGetPublicUrl = vi.fn().mockReturnValue({ data: { publicUrl: 'https://example.com/file.pdf' } })
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(chainMock()),
      rpc: authorizeImport,
      storage: {
        from: vi.fn().mockReturnValue({
          upload: mockUpload,
          getPublicUrl: mockGetPublicUrl,
        }),
      },
    } as never)

    const metadata = [
      {
        id: 'f1',
        type: 'expense',
        data: {
          date: '2026-01-01',
          supplier: 'Test Store',
          subtotal: 80,
          vatRate: 25,
          vatAmount: 20,
          total: 100,
          currency: 'SEK',
          category: 'other',
        },
        suggestedFilename: 'receipt-test',
      },
    ]

    const { POST } = await import('@/app/api/import/batch/route')
    const formData = new FormData()
    formData.append('metadata', JSON.stringify(metadata))
    const blob = new Blob(['pdf-content'], { type: 'application/pdf' })
    formData.append('file_f1', blob, 'receipt.pdf')

    const req = new Request('http://localhost/api/import/batch', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.results).toBeDefined()
    expect(body.summary).toBeDefined()
    expect(body.summary.total).toBe(1)
    expect(body.summary.succeeded).toBe(uploadFails||!allowed?0:1)
    expect(body.results[0].success).toBe(!uploadFails&&allowed)
    expect(authorizeImport).toHaveBeenCalledTimes(allowed ? 1 : 0)
    if(allowed)expect(mockUpload).toHaveBeenCalledWith(expect.stringMatching(/^receipts\/2026\/[a-f0-9-]{36}-receipt-test\.pdf$/),expect.anything(),expect.objectContaining({upsert:false}))
    if(!allowed)expect(mockUpload).not.toHaveBeenCalled()
    if(uploadFails||!allowed)expect(body.results[0].success).toBe(false)
  })

  it('reports failed expense without inserting when currency lookup fails', async () => {
    vi.mocked(getRateServer).mockRejectedValueOnce(new Error('TEST rate unavailable'))
    const insertExpense = vi.fn()
    const client = mockAuthClient()
    // Route makes several prefetch queries (clients, duplicate checks across
    // tables) before the insert. Return empty results for all prefetches and
    // the inserted row for the final expense insert — table-name aware so
    // this test doesn't break when new prefetch queries are added.
    let expenseCalls = 0
    client.from.mockImplementation((table: string) => {
      if(table==='company_members')return chainMock({company_id:'company-1'},null)
      if(table==='companies')return chainMock({base_currency:'SEK'},null)
      if (table === 'expenses') {
        expenseCalls++
        // First two expense calls are prefetches (duplicate + file_size check),
        // any later call is the insert.
        if (expenseCalls > 2) { const ch=chainMock({id:'exp-1'},null);ch.maybeSingle.mockResolvedValue({data:null,error:null});ch.insert=insertExpense.mockReturnValue(ch);return ch }
      }
      return chainMock([], null)
    })
    vi.mocked(createClient).mockResolvedValue(client as never)

    const mockUpload = vi.fn().mockResolvedValue({ error: null })
    const mockGetPublicUrl = vi.fn().mockReturnValue({ data: { publicUrl: 'https://example.com/file.pdf' } })
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(chainMock()),
      storage: {
        from: vi.fn().mockReturnValue({
          upload: mockUpload,
          getPublicUrl: mockGetPublicUrl,
        }),
      },
    } as never)

    const metadata = [
      {
        id: 'f1',
        type: 'expense',
        data: {
          date: '2026-01-01',
          supplier: 'Test Store',
          subtotal: 80,
          vatRate: 25,
          vatAmount: 20,
          total: 100,
          currency: 'EUR',
          category: 'other',
        },
        suggestedFilename: 'receipt-test',
      },
    ]

    const { POST } = await import('@/app/api/import/batch/route')
    const formData = new FormData()
    formData.append('metadata', JSON.stringify(metadata))
    const blob = new Blob(['pdf-content'], { type: 'application/pdf' })
    formData.append('file_f1', blob, 'receipt.pdf')

    const req = new Request('http://localhost/api/import/batch', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.results).toBeDefined()
    expect(body.summary).toBeDefined()
    expect(body.summary.total).toBe(1)
    expect(body.results[0].success).toBe(false)
    expect(body.results[0].error).toContain('Currency conversion unavailable')
    expect(mockUpload).not.toHaveBeenCalled()
    expect(insertExpense).not.toHaveBeenCalled()
  })

  it.each(['clients','expenses','invoices','company_documents','company_members','companies'].flatMap(table=>[ [table,'error'],[table,'null'] ]))('stops before side effects when %s returns %s',async (failedTable,mode)=>{
    const client=mockAuthClient()
    client.from.mockImplementation((table:string)=>{
      if(table===failedTable)return chainMock(null,mode==='error'?{message:'unavailable'}:null)
      return chainMock(table==='company_members'?{company_id:'company-1'}:table==='companies'?{base_currency:'SEK'}:[],null)
    })
    vi.mocked(createClient).mockResolvedValue(client as never)
    const storageFrom=vi.fn()
    vi.mocked(createAdminClient).mockReturnValue({storage:{from:storageFrom}} as never)
    const form=new FormData()
    form.append('metadata',JSON.stringify([{id:'one',type:'expense',suggestedFilename:'fixture',data:{date:'2026-12-01',supplier:'Test',total:10,currency:'SEK'}}]))
    form.append('file_one',new Blob(['receipt'],{type:'application/pdf'}),'receipt.pdf')
    const {POST}=await import('@/app/api/import/batch/route')
    const response=await POST(new Request('http://localhost/api/import/batch',{method:'POST',body:form}) as never)
    expect(response.status).toBe(503)
    expect((await response.json()).error).toContain('Nothing was imported')
    expect(runAccountExternalOperation).not.toHaveBeenCalled()
    expect(storageFrom).not.toHaveBeenCalled()
  })

  it('handles missing file gracefully', async () => {
    const client = mockAuthClient()
    client.from.mockImplementation((table:string)=>chainMock(table==='company_members'?{company_id:'company-1'}:table==='companies'?{base_currency:'SEK'}:[],null))
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(chainMock()),
      storage: { from: vi.fn() },
    } as never)

    const metadata = [
      {
        id: 'f1',
        type: 'expense',
        data: {
          date: '2026-01-01',
          supplier: 'Test',
          subtotal: 80,
          vatRate: 25,
          vatAmount: 20,
          total: 100,
          currency: 'SEK',
          category: 'other',
        },
        suggestedFilename: 'receipt-test',
      },
    ]

    const { POST } = await import('@/app/api/import/batch/route')
    const formData = new FormData()
    formData.append('metadata', JSON.stringify(metadata))
    // Don't attach file_f1

    const req = new Request('http://localhost/api/import/batch', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.results[0].success).toBe(false)
    expect(body.results[0].error).toBe('File missing')
  })
})

// ---------------------------------------------------------------------------
// 40. import/parse-invoice POST
// ---------------------------------------------------------------------------

describe('POST /api/import/parse-invoice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('returns 429 when rate limited', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: false, remaining: 0 })

    const { POST } = await import('@/app/api/import/parse-invoice/route')
    const formData = new FormData()
    const req = new Request('http://localhost/api/import/parse-invoice', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(429)
  })

  it('returns 400 when no file provided', async () => {
    const { POST } = await import('@/app/api/import/parse-invoice/route')
    const formData = new FormData()
    const req = new Request('http://localhost/api/import/parse-invoice', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('No file provided')
  })

  it('returns 422 when extracted text is too short', async () => {
    vi.mocked(extractTextFromPDF).mockResolvedValue('Short')

    const { POST } = await import('@/app/api/import/parse-invoice/route')
    const formData = new FormData()
    formData.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'invoice.pdf')
    const req = new Request('http://localhost/api/import/parse-invoice', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toContain('too short')
  })

  it('parses invoice on happy path', async () => {
    const longText = 'A'.repeat(200) // Enough text to pass the 100 char check
    vi.mocked(extractTextFromPDF).mockResolvedValue(longText)
    vi.mocked(parseInvoiceWithAI).mockResolvedValue({
      clientName: 'Test Client AB',
      invoiceNumber: 42,
      date: '2026-01-15',
      dueDate: '2026-02-15',
      total: 10000,
      lines: [{ description: 'Konsert', amount: 10000 }],
    } as never)
    vi.mocked(matchClient).mockResolvedValue({
      id: 'cl1',
      name: 'Test Client AB',
      score: 0.98,
    } as never)

    const { POST } = await import('@/app/api/import/parse-invoice/route')
    const formData = new FormData()
    formData.append('file', new Blob(['%PDF-1.4 content'], { type: 'application/pdf' }), 'invoice.pdf')
    const req = new Request('http://localhost/api/import/parse-invoice', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.clientName).toBe('Test Client AB')
    expect(body.data.invoiceNumber).toBe(42)
    expect(body.data.clientMatch).toBeDefined()
    expect(body.data.clientMatch.id).toBe('cl1')
    expect(body.data.rawText).toBeDefined()
  })

  it('overrides invoice number when provided in form data', async () => {
    const longText = 'B'.repeat(200)
    vi.mocked(extractTextFromPDF).mockResolvedValue(longText)
    vi.mocked(parseInvoiceWithAI).mockResolvedValue({
      clientName: 'Client',
      invoiceNumber: 99,
      total: 5000,
    } as never)
    vi.mocked(matchClient).mockResolvedValue(null as never)

    const { POST } = await import('@/app/api/import/parse-invoice/route')
    const formData = new FormData()
    formData.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'invoice.pdf')
    formData.append('invoiceNumber', '123')
    const req = new Request('http://localhost/api/import/parse-invoice', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.invoiceNumber).toBe(123)
  })

  it('returns 500 when parser throws', async () => {
    vi.mocked(extractTextFromPDF).mockRejectedValue(new Error('PDF parse error'))

    const { POST } = await import('@/app/api/import/parse-invoice/route')
    const formData = new FormData()
    formData.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'invoice.pdf')
    const req = new Request('http://localhost/api/import/parse-invoice', {
      method: 'POST',
      body: formData,
    })
    const res = await POST(req as never)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toBe('Failed to parse invoice')
  })
})
