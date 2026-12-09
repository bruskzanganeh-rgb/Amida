vi.mock('@/lib/purchase-reservation', () => ({ purchaseReservation: vi.fn().mockResolvedValue(true), refreshStripeCheckout: vi.fn().mockResolvedValue(undefined) }))
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(),
}))

vi.mock('@/lib/stripe', () => ({
  getStripe: vi.fn(),
}))

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: vi.fn(() => ({ success: true, remaining: 10 })),
  rateLimitResponse: vi.fn(() => new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 })),
}))

vi.mock('@/lib/schemas/stripe', () => ({
  createCheckoutSchema: { safeParse: vi.fn() },
}))

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getStripe } from '@/lib/stripe'
import { rateLimit } from '@/lib/rate-limit'
import { createCheckoutSchema } from '@/lib/schemas/stripe'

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
  const methods = ['select', 'insert', 'update', 'delete', 'eq', 'limit', 'is']
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain)
  }
  chain.maybeSingle = vi.fn().mockResolvedValue(result)
  chain.single = vi.fn().mockResolvedValue(result)
  chain.then = thenFn
  return chain
}

// ---------------------------------------------------------------------------
// 35. stripe/create-checkout POST
// ---------------------------------------------------------------------------

describe('POST /api/stripe/create-checkout', () => {
  afterEach(() => vi.unstubAllEnvs())
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(rateLimit).mockReturnValue({ success: true, remaining: 5 })
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
    vi.stubEnv('STRIPE_PRO_MONTHLY_PRICE_ID', 'price_pro')
    vi.stubEnv('STRIPE_TEAM_MONTHLY_PRICE_ID', 'price_team')
    vi.mocked(createAdminClient).mockReturnValue({ from: vi.fn().mockReturnValue(chainMock({id:'saved'})) } as never)
  })

  it('returns 429 when rate limited', async () => {
    vi.mocked(rateLimit).mockReturnValue({ success: false, remaining: 0 })

    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const req = new Request('http://localhost/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    expect(res.status).toBe(429)
  })

  it('returns 401 when not authenticated', async () => {
    const client = mockAuthClient(null)
    vi.mocked(createClient).mockResolvedValue(client as never)

    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const req = new Request('http://localhost/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('returns 400 for invalid data', async () => {
    const client = mockAuthClient()
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createCheckoutSchema.safeParse).mockReturnValue({ success: false } as never)

    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const req = new Request('http://localhost/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('creates checkout session on happy path (existing customer)', async () => {
    const client = mockAuthClient()
    client.from.mockReturnValue(chainMock({ stripe_customer_id: 'cus_existing' }))
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createCheckoutSchema.safeParse).mockReturnValue({
      success: true,
      data: { priceId: 'price_pro', plan: 'pro' },
    } as never)

    vi.mocked(getStripe).mockReturnValue({
      checkout: {
        sessions: {
          list: vi.fn().mockResolvedValue({data:[]}),
          create: vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/test' }),
        },
      },
    } as never)

    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const req = new Request('http://localhost/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    const body = await res.json()
    expect(body.url).toBe('https://checkout.stripe.com/test')
  })

  it.each([false, true])('honors trial terms after checkout was opened (prior subscription: %s)', async (priorSubscription) => {
    const client = mockAuthClient()
    client.from.mockReturnValue(chainMock({ stripe_customer_id: 'cus_existing' }))
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createCheckoutSchema.safeParse).mockReturnValue({
      success: true, data: { priceId: 'price_pro', plan: 'pro', trial: true },
    } as never)
    const createSession = vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/test' })
    vi.mocked(getStripe).mockReturnValue({
      subscriptions: { list: vi.fn().mockResolvedValue({ data: priorSubscription ? [{ id: 'previous' }] : [] }) },
      checkout: { sessions: { list: vi.fn().mockResolvedValue({ data: [] }), create: createSession } },
    } as never)
    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const response = await POST(new Request('http://localhost/api/stripe/create-checkout', { method: 'POST', body: '{}' }))
    if (priorSubscription) {
      expect(response.status).toBe(409)
      expect(createSession).not.toHaveBeenCalled()
    } else {
      expect(response.status).toBe(200)
      expect(createSession.mock.calls[0][0].subscription_data.trial_period_days).toBe(14)
    }
  })

  it('creates Stripe customer when none exists', async () => {
    const client = mockAuthClient()
    const ch = chainMock({ stripe_customer_id: null })
    const updateCh = chainMock()
    let callCount = 0
    client.from.mockImplementation(() => {
      callCount++
      if (callCount === 1) return ch // subscription lookup
      return updateCh // subscription update
    })
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createCheckoutSchema.safeParse).mockReturnValue({
      success: true,
      data: { priceId: 'price_pro', plan: 'pro' },
    } as never)

    const mockCustomersCreate = vi.fn().mockResolvedValue({ id: 'cus_new' })
    vi.mocked(getStripe).mockReturnValue({
      customers: { create: mockCustomersCreate },
      checkout: {
        sessions: {
          list: vi.fn().mockResolvedValue({data:[]}),
          create: vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/new' }),
        },
      },
    } as never)

    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const req = new Request('http://localhost/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    const body = await res.json()
    expect(body.url).toBe('https://checkout.stripe.com/new')
    expect(mockCustomersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { user_id: 'user-1' } }),
      { idempotencyKey: 'amida-customer-user-1' },
    )
  })

  it('returns 403 for team plan when user is not owner', async () => {
    const client = mockAuthClient()
    client.from.mockReturnValue(chainMock({ company_id: 'c1', role: 'member' }))
    vi.mocked(createClient).mockResolvedValue(client as never)
    vi.mocked(createCheckoutSchema.safeParse).mockReturnValue({
      success: true,
      data: { priceId: 'price_team', plan: 'team' },
    } as never)

    const { POST } = await import('@/app/api/stripe/create-checkout/route')
    const req = new Request('http://localhost/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({}),
    })
    const res = await POST(req)
    expect(res.status).toBe(403)
  })
})

// ---------------------------------------------------------------------------
// 37. iap/validate POST
// ---------------------------------------------------------------------------

// Apple purchase scenarios now live in apple-iap-routes.test.ts and
// apple-iap-verification.test.ts; no development-mode verification bypass.
