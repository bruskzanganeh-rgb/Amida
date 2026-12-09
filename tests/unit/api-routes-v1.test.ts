import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/api-auth', () => ({
  validateApiKey: vi.fn(),
  requireScope: vi.fn(),
}))

vi.mock('@/lib/api-response', () => ({
  apiSuccess: vi.fn((data: unknown, status = 200) => {
    return Response.json({ success: true, data }, { status })
  }),
  apiError: vi.fn((error: string, status = 400) => {
    return Response.json({ success: false, error }, { status })
  }),
  apiValidationError: vi.fn((fieldErrors: unknown) => {
    return Response.json({ success: false, error: 'Validation failed', fieldErrors }, { status: 400 })
  }),
}))

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: vi.fn(() => ({ success: true, remaining: 10 })),
  rateLimitResponse: vi.fn(() => new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 })),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(),
}))

vi.mock('@/lib/schemas/gig', () => ({
  createGigSchema: { safeParse: vi.fn() },
}))

vi.mock('@/lib/schemas/client', () => ({
  createClientSchema: { safeParse: vi.fn() },
}))

vi.mock('@/lib/schemas/invoice', () => ({
  createInvoiceSchema: { safeParse: vi.fn() },
}))

vi.mock('@/lib/expenses/categories', () => ({
  EXPENSE_CATEGORIES: ['transport', 'software', 'supplies', 'other'],
}))

vi.mock('@/lib/currency/exchange', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/currency/exchange')>(),
  getRateServer: vi.fn(),
}))

import { getRateServer } from '@/lib/currency/exchange'
import { validateApiKey, requireScope } from '@/lib/api-auth'
import { rateLimit } from '@/lib/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { createGigSchema } from '@/lib/schemas/gig'
import { createClientSchema } from '@/lib/schemas/client'
import { createInvoiceSchema } from '@/lib/schemas/invoice'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function chainMock(data: unknown = null, error: unknown = null, count = 0) {
  const result = { data, error, count }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {}
  const thenFn = (resolve: (v: unknown) => void) => resolve(result)
  const methods = [
    'select',
    'insert',
    'update',
    'delete',
    'eq',
    'neq',
    'is',
    'in',
    'gte',
    'lte',
    'or',
    'order',
    'limit',
    'range',
  ]
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain)
  }
  chain.single = vi.fn().mockResolvedValue(result)
  chain.maybeSingle = vi.fn().mockResolvedValue(result)
  chain.then = thenFn
  return chain
}

function mockAuthSuccess() {
  vi.mocked(validateApiKey).mockResolvedValue({
    success: true,
    userId: 'user-1',
    scopes: [
      'read:gigs',
      'write:gigs',
      'read:clients',
      'write:clients',
      'read:invoices',
      'write:invoices',
      'read:expenses',
      'write:expenses',
    ],
    keyId: 'key-1',
  })
  vi.mocked(requireScope).mockReturnValue({ success: true })
}

function mockAuthFail() {
  vi.mocked(validateApiKey).mockResolvedValue({
    success: false,
    error: 'Invalid API key',
    status: 401,
  })
}

function mockScopeFail() {
  vi.mocked(validateApiKey).mockResolvedValue({
    success: true,
    userId: 'user-1',
    scopes: [],
    keyId: 'key-1',
  })
  vi.mocked(requireScope).mockReturnValue({
    success: false,
    error: 'Insufficient permissions',
    status: 403,
  })
}

// ---------------------------------------------------------------------------
// 26. v1/gigs GET + POST
// ---------------------------------------------------------------------------

describe('GET /api/v1/gigs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 429 when rate limited', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: false, remaining: 0 })

    const { GET } = await import('@/app/api/v1/gigs/route')
    const req = new Request('http://localhost/api/v1/gigs', {
      headers: { authorization: 'Bearer ak_test' },
    })
    const res = await GET(req as never)
    expect(res.status).toBe(429)
  })

  it('returns 401 when API key is invalid', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockAuthFail()

    const { GET } = await import('@/app/api/v1/gigs/route')
    const req = new Request('http://localhost/api/v1/gigs', {
      headers: { authorization: 'Bearer invalid' },
    })
    const res = await GET(req as never)
    expect(res.status).toBe(401)
  })

  it('returns 403 when scope is missing', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockScopeFail()

    const { GET } = await import('@/app/api/v1/gigs/route')
    const req = new Request('http://localhost/api/v1/gigs', {
      headers: { authorization: 'Bearer ak_test' },
    })
    const res = await GET(req as never)
    expect(res.status).toBe(403)
  })

  it('returns gigs on happy path', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockAuthSuccess()

    const ch = chainMock([{ id: 'g1', project_name: 'Concert' }], null, 1)

    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(ch),
    } as never)

    const { GET } = await import('@/app/api/v1/gigs/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest(new URL('http://localhost/api/v1/gigs?limit=10'), {
      headers: { authorization: 'Bearer ak_test123456789012345678901234567890123456789012345678901234567890' },
    })
    const res = await GET(req)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.gigs).toHaveLength(1)
  })

  it('returns 500 on DB error', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockAuthSuccess()

    // Make the chain throw when awaited
    const ch = chainMock()
    ch.then = (_resolve: unknown, reject: (e: Error) => void) => reject(new Error('DB failure'))

    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(ch),
    } as never)

    const { GET } = await import('@/app/api/v1/gigs/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest(new URL('http://localhost/api/v1/gigs'), {
      headers: { authorization: 'Bearer ak_test' },
    })
    const res = await GET(req)
    expect(res.status).toBe(500)
  })
})

describe('POST /api/v1/gigs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns 401 when API key is invalid', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockAuthFail()

    const { POST } = await import('@/app/api/v1/gigs/route')
    const req = new Request('http://localhost/api/v1/gigs', {
      method: 'POST',
      headers: { authorization: 'Bearer invalid' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(401)
  })

  it('returns 400 for invalid data', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockAuthSuccess()
    vi.mocked(createGigSchema.safeParse).mockReturnValue({
      success: false,
      error: { flatten: () => ({ fieldErrors: { dates: ['Required'] } }) },
    } as never)

    const { POST } = await import('@/app/api/v1/gigs/route')
    const req = new Request('http://localhost/api/v1/gigs', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it.each([
    [{ data: null, error: null }, 500],
    [{ data: {}, error: null }, 500],
    [{ data: { id: 1 }, error: null }, 500],
    [{ data: null, error: { code: 'P0004' } }, 500],
    [{ data: null, error: { code: '42501' } }, 403],
    [{ data: null, error: { code: '23505' } }, 400],
  ])('does not report an unconfirmed or rejected transaction as created', async (result, status) => {
    mockAuthSuccess()
    vi.mocked(createGigSchema.safeParse).mockReturnValue({success:true,data:{gig_type_id:'gt1',dates:['2026-01-01'],status:'accepted',currency:'SEK'}} as never)
    const rpc=vi.fn().mockResolvedValue(result)
    vi.mocked(createAdminClient).mockReturnValue({rpc} as never)
    const {POST}=await import('@/app/api/v1/gigs/route')
    const res=await POST(new Request('http://localhost/api/v1/gigs',{method:'POST',headers:{authorization:'Bearer ak_test'},body:'{}'}) as never)
    expect(res.status).toBe(status)
    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc).toHaveBeenCalledWith('create_api_gig_with_dates',{p_user_id:'user-1',p_gig:{gig_type_id:'gt1',status:'accepted',currency:'SEK'},p_dates:['2026-01-01']})
  })

  it('creates gig on happy path', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
    mockAuthSuccess()
    vi.mocked(createGigSchema.safeParse).mockReturnValue({
      success: true,
      data: { gig_type_id: 'gt1', dates: ['2026-01-01'], fee: 1000, status: 'tentative' },
    } as never)

    vi.mocked(createAdminClient).mockReturnValue({ rpc: vi.fn().mockResolvedValue({data:{id:'gig-1',gig_dates:[{date:'2026-01-01'}]},error:null}) } as never)

    const { POST } = await import('@/app/api/v1/gigs/route')
    const req = new Request('http://localhost/api/v1/gigs', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(201)
  })
})

// ---------------------------------------------------------------------------
// 27. v1/clients GET + POST
// ---------------------------------------------------------------------------

describe('GET /api/v1/clients', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('returns 401 when API key is invalid', async () => {
    mockAuthFail()

    const { GET } = await import('@/app/api/v1/clients/route')
    const req = new Request('http://localhost/api/v1/clients', {
      headers: { authorization: 'Bearer invalid' },
    })
    const res = await GET(req as never)
    expect(res.status).toBe(401)
  })

  it('returns clients on happy path', async () => {
    mockAuthSuccess()

    const ch = chainMock([{ id: 'cl1', name: 'Client A' }], null, 1)
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(ch),
    } as never)

    const { GET } = await import('@/app/api/v1/clients/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest(new URL('http://localhost/api/v1/clients'), {
      headers: { authorization: 'Bearer ak_test' },
    })
    const res = await GET(req)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.clients).toHaveLength(1)
  })
})

describe('POST /api/v1/clients', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('returns 400 for invalid data', async () => {
    mockAuthSuccess()
    vi.mocked(createClientSchema.safeParse).mockReturnValue({
      success: false,
      error: { flatten: () => ({ fieldErrors: { name: ['Required'] } }) },
    } as never)

    const { POST } = await import('@/app/api/v1/clients/route')
    const req = new Request('http://localhost/api/v1/clients', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it('creates client on happy path', async () => {
    mockAuthSuccess()
    vi.mocked(createClientSchema.safeParse).mockReturnValue({
      success: true,
      data: { name: 'New Client' },
    } as never)

    let callCount = 0
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        callCount++
        if (callCount === 1) return chainMock({ company_id: 'c1' }) // membership
        return chainMock({ id: 'cl-new', name: 'New Client' }) // insert
      }),
    } as never)

    const { POST } = await import('@/app/api/v1/clients/route')
    const req = new Request('http://localhost/api/v1/clients', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(201)
  })
})

// ---------------------------------------------------------------------------
// 28. v1/invoices GET + POST
// ---------------------------------------------------------------------------

describe('GET /api/v1/invoices', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('returns 401 when API key is invalid', async () => {
    mockAuthFail()

    const { GET } = await import('@/app/api/v1/invoices/route')
    const req = new Request('http://localhost/api/v1/invoices', {
      headers: { authorization: 'Bearer invalid' },
    })
    const res = await GET(req as never)
    expect(res.status).toBe(401)
  })

  it('returns invoices on happy path', async () => {
    mockAuthSuccess()

    const ch = chainMock([{ id: 'inv1', invoice_number: 1 }], null, 1)
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockReturnValue(ch),
    } as never)

    const { GET } = await import('@/app/api/v1/invoices/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest(new URL('http://localhost/api/v1/invoices'), {
      headers: { authorization: 'Bearer ak_test' },
    })
    const res = await GET(req)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.invoices).toHaveLength(1)
  })
})

describe('POST /api/v1/invoices', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('returns 400 for invalid data', async () => {
    mockAuthSuccess()
    vi.mocked(createInvoiceSchema.safeParse).mockReturnValue({
      success: false,
      error: { flatten: () => ({ fieldErrors: { client_id: ['Required'] } }) },
    } as never)

    const { POST } = await import('@/app/api/v1/invoices/route')
    const req = new Request('http://localhost/api/v1/invoices', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })

  it('creates invoice on happy path', async () => {
    mockAuthSuccess()
    vi.mocked(createInvoiceSchema.safeParse).mockReturnValue({
      success: true,
      data: {
        client_id: 'cl1',
        vat_rate: 25,
        payment_terms: 30,
        lines: [{ description: 'Service', quantity: 1, unit_price: 1000, vat_rate: 25 }],
      },
    } as never)

    let invoiceCalls = 0
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn().mockImplementation((table: string) => {
        if (table === 'company_settings') return chainMock({ timezone: 'Europe/Stockholm' })
        if (table === 'company_members') return chainMock({ company_id: 'comp-1' })
        if (table === 'invoice_lines') return { insert: vi.fn().mockResolvedValue({ error: null }) }
        if (table === 'invoices') {
          invoiceCalls++
          // 1st: insert invoice, 2nd: fetch full invoice
          return invoiceCalls === 1
            ? chainMock({ id: 'inv-new', invoice_number: 43 })
            : chainMock({ id: 'inv-new', total: 1250 })
        }
        return chainMock(null)
      }),
      // Atomic invoice-number allocation
      rpc: vi.fn().mockResolvedValue({ data: 43, error: null }),
    } as never)

    const { POST } = await import('@/app/api/v1/invoices/route')
    const req = new Request('http://localhost/api/v1/invoices', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(201)
  })
})

// ---------------------------------------------------------------------------
// 29. v1/expenses GET + POST
// ---------------------------------------------------------------------------

describe('GET /api/v1/expenses', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('returns 401 when API key is invalid', async () => {
    mockAuthFail()

    const { GET } = await import('@/app/api/v1/expenses/route')
    const req = new Request('http://localhost/api/v1/expenses', {
      headers: { authorization: 'Bearer invalid' },
    })
    const res = await GET(req as never)
    expect(res.status).toBe(401)
  })

  it('returns expenses on happy path', async () => {
    mockAuthSuccess()

    const ch = chainMock([{ id: 'e1', supplier: 'Store', amount: 100 }], null, 1)
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) => table === 'company_members' ? chainMock({ company_id: 'company-1' }) : table === 'companies' ? chainMock({ gig_visibility: 'shared' }) : ch),
    } as never)

    const { GET } = await import('@/app/api/v1/expenses/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest(new URL('http://localhost/api/v1/expenses'), {
      headers: { authorization: 'Bearer ak_test' },
    })
    const res = await GET(req)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.expenses).toHaveLength(1)
    expect(ch.eq).toHaveBeenCalledWith('company_id', 'company-1')
    expect(ch.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })
})

describe('POST /api/v1/expenses', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 10 })
  })

  it('creates expense on happy path', async () => {
    mockAuthSuccess()

    // The route uses a local zod schema, so we need to provide valid data
    // that would pass the real schema. We'll mock at the DB level.
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) => chainMock(table === 'company_members' ? { company_id: 'company-1' } : table === 'companies' ? { base_currency: 'SEK' } : { id: 'e-new', supplier: 'Test', amount: 50 })),
    } as never)

    const { POST } = await import('@/app/api/v1/expenses/route')
    const req = new Request('http://localhost/api/v1/expenses', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({ date: '2026-01-01', supplier: 'Test', amount: 50 }),
    })
    const res = await POST(req as never)
    expect(res.status).toBe(201)
  })

  it.each([
    ['removed or missing member', null, null, { base_currency: 'SEK' }, 403],
    ['membership read failure', null, { message: 'unavailable' }, { base_currency: 'SEK' }, 503],
    ['unknown company currency', { company_id: 'company-1' }, null, { base_currency: 'XXX' }, 503],
  ])('does not insert for %s', async (_label, membership, error, company, status) => {
    mockAuthSuccess()
    const expense = chainMock()
    const member = chainMock(membership, error)
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) => table === 'company_members' ? member : table === 'companies' ? chainMock(company) : expense),
    } as never)
    const { POST } = await import('@/app/api/v1/expenses/route')
    const res = await POST(new Request('http://localhost/api/v1/expenses', {
      method: 'POST', body: JSON.stringify({ date: '2026-01-02', supplier: 'Test', amount: 30 }),
    }) as never)
    expect(res.status).toBe(status)
    expect(member.is).toHaveBeenCalledWith('removed_at', null)
    expect(expense.insert).not.toHaveBeenCalled()
  })

  it.each(['failure', 'invalid', 'valid'])('handles foreign conversion: %s', async mode => {
    mockAuthSuccess()
    const expense = chainMock({ id: 'created' })
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) => table === 'company_members' ? chainMock({ company_id: 'company-1' }) : table === 'companies' ? chainMock({ base_currency: 'SEK' }) : expense),
    } as never)
    if (mode === 'failure') vi.mocked(getRateServer).mockRejectedValueOnce(new Error('offline'))
    else vi.mocked(getRateServer).mockResolvedValueOnce(mode === 'valid' ? 11 : NaN)
    const { POST } = await import('@/app/api/v1/expenses/route')
    const res = await POST(new Request('http://localhost/api/v1/expenses', {
      method: 'POST', body: JSON.stringify({ date: '2026-01-02', supplier: 'Test', amount: 30, currency: 'EUR', amount_base: 999, company_id: 'wrong' }),
    }) as never)
    expect(res.status).toBe(mode === 'valid' ? 201 : 503)
    if (mode === 'valid') expect(expense.insert).toHaveBeenCalledWith(expect.objectContaining({ company_id: 'company-1', amount_base: 330, currency: 'EUR', user_id: 'user-1' }))
    else expect(expense.insert).not.toHaveBeenCalled()
  })

  it.each(['personal', 'shared', 'denied', 'error'])('checks linked gig access: %s', async mode => {
    mockAuthSuccess()
    const expense = chainMock({ id: 'created' })
    const gig = chainMock(mode === 'denied' ? null : { id: 'gig' }, mode === 'error' ? { message: 'offline' } : null)
    vi.mocked(createAdminClient).mockReturnValue({
      from: vi.fn((table: string) => table === 'company_members' ? chainMock({ company_id: 'company-1' }) : table === 'companies' ? chainMock({ base_currency: 'SEK', gig_visibility: mode === 'shared' ? 'shared' : 'personal' }) : table === 'gigs' ? gig : expense),
    } as never)
    const { POST } = await import('@/app/api/v1/expenses/route')
    const res = await POST(new Request('http://localhost/api/v1/expenses', {
      method: 'POST', body: JSON.stringify({ date: '2026-01-02', supplier: 'Test', amount: 30, gig_id: '11111111-1111-4111-8111-111111111111' }),
    }) as never)
    expect(gig.eq).toHaveBeenCalledWith('company_id', 'company-1')
    if (mode === 'shared') expect(gig.eq).not.toHaveBeenCalledWith('user_id', 'user-1')
    else expect(gig.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(res.status).toBe(mode === 'denied' ? 404 : mode === 'error' ? 503 : 201)
    if (mode === 'denied' || mode === 'error') expect(expense.insert).not.toHaveBeenCalled()
  })

  it.each([{ date: '2026-02-31' }, { currency: 'XXX' }])('rejects invalid date or currency %j', async invalid => {
    mockAuthSuccess()
    const { POST } = await import('@/app/api/v1/expenses/route')
    const res = await POST(new Request('http://localhost/api/v1/expenses', {
      method: 'POST', body: JSON.stringify({ date: '2026-01-02', supplier: 'Test', amount: 30, ...invalid }),
    }) as never)
    expect(res.status).toBe(400)
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('returns 400 for invalid expense data', async () => {
    mockAuthSuccess()

    const { POST } = await import('@/app/api/v1/expenses/route')
    const req = new Request('http://localhost/api/v1/expenses', {
      method: 'POST',
      headers: { authorization: 'Bearer ak_test' },
      body: JSON.stringify({}), // missing required fields
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
  })
})


describe('API v1 gig deletion confirmation', () => {
  beforeEach(() => { vi.clearAllMocks(); mockAuthSuccess() })

  it.each([
    [{ id: 'gig-1' }, null, 200],
    [null, null, 404],
    [{ id: 'different' }, null, 404],
    [null, { message: 'foreign key constraint' }, 500],
  ])('requires the scoped deleted row (%j)', async (data, error, status) => {
    const chain = chainMock(data, error)
    const from = vi.fn().mockReturnValue(chain)
    vi.mocked(createAdminClient).mockReturnValue({ from } as never)
    const { DELETE } = await import('@/app/api/v1/gigs/[id]/route')
    const response = await DELETE(new Request('http://localhost/api/v1/gigs/gig-1', {
      method: 'DELETE', headers: { authorization: 'Bearer test-key' },
    }) as never, { params: Promise.resolve({ id: 'gig-1' }) })
    expect(response.status).toBe(status)
    expect(from).toHaveBeenCalledTimes(1)
    expect(from).toHaveBeenCalledWith('gigs')
    expect(chain.delete).toHaveBeenCalledTimes(1)
    expect(chain.eq).toHaveBeenCalledWith('id', 'gig-1')
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })
})
