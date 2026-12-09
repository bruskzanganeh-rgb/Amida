import { describe, it, expect, vi, beforeEach } from 'vitest'

// ---------------------------------------------------------------------------
// Mocks — must be declared before imports that reference the mocked modules
// ---------------------------------------------------------------------------

const mockFinish = vi.hoisted(()=>vi.fn())
vi.mock('@/lib/business-owner-cutover',()=>({finishOwnerPayment:mockFinish}))
const mockSetupRetrieve = vi.fn()
const mockConstructEvent = vi.fn()
const mockSubscriptionsRetrieve = vi.fn()
const mockSubscriptionsList = vi.fn()

vi.mock('@/lib/stripe', () => ({
  getStripe: vi.fn(() => ({
    setupIntents: { retrieve: mockSetupRetrieve },
    webhooks: { constructEvent: mockConstructEvent },
    subscriptions: { retrieve: mockSubscriptionsRetrieve, list: mockSubscriptionsList },
  })),
  getPlanFromPriceId: vi.fn((priceId: string | undefined | null) => (priceId?.includes('team') ? 'team' : 'pro')),
}))

const mockFrom = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ from: mockFrom })),
}))

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => ({
    get: vi.fn((name: string) => (name === 'stripe-signature' ? 'sig_test' : null)),
  })),
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: vi.fn((data: Record<string, unknown>, opts?: { status?: number }) => ({
      data,
      status: opts?.status ?? 200,
    })),
  },
}))

import { POST } from '@/app/api/stripe/webhook/route'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockRequest(body: string): Request {
  return new Request('http://localhost/api/stripe/webhook', {
    method: 'POST',
    body,
    headers: { 'stripe-signature': 'sig_test' },
  })
}

/**
 * Creates a fluent Supabase chain mock that supports
 * `.from(t).select(...).eq(...).single()` and `.from(t).update(...).eq(...)`
 */
function createChainMock(returnData: unknown = { id: 'saved', company_id: 'comp-1' }) {
  if (returnData && typeof returnData === 'object') returnData = {updated_at:'2026-12-04T10:00:00Z', ...returnData}
  const chain: Record<string, ReturnType<typeof vi.fn>> = {
    select: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({data:returnData}),
    single: vi.fn().mockResolvedValue({ data: returnData }),
  }
  return chain
}

/**
 * Builds a minimal Stripe Event object for `constructEvent` to return.
 */
function makeEvent(type: string, data: Record<string, unknown>) {
  const object = { id: 'sub_current', customer: 'cus_expected', ...data }
  if (type === 'customer.subscription.updated') mockSubscriptionsRetrieve.mockResolvedValueOnce(object)
  return { type, created: 1700000000, data: { object } }
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('POST /api/stripe/webhook', () => {
  it('records a confirmed successor card without changing the owner or subscription', async () => {
    const meta = {purpose:'business_owner_handover',offer_id:'offer',successor_id:'successor'}
    mockConstructEvent.mockReturnValue(makeEvent('checkout.session.completed',{mode:'setup',setup_intent:'seti_1',metadata:meta}))
    mockSetupRetrieve.mockResolvedValue({id:'seti_1',status:'succeeded',customer:'cus_expected',usage:'off_session',payment_method:'pm_new',metadata:meta})
    const update = {...createChainMock(),not:vi.fn().mockReturnThis(),gt:vi.fn().mockReturnThis()}
    mockFrom.mockReturnValue(update)
    expect((await POST(createMockRequest('{}'))).status).toBe(200)
    expect(mockFrom.mock.calls).toEqual([['business_owner_offers']])
    expect(update.update).toHaveBeenCalledWith(expect.objectContaining({payment_method_id:'pm_new'}))
    expect(update.is).toHaveBeenCalledWith('payment_confirmed_at',null)
    expect(mockFinish).toHaveBeenCalledWith(expect.anything(),expect.anything(),'offer','seti_1')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockSubscriptionsRetrieve.mockReset()
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test'
  })

  // -----------------------------------------------------------------------
  // 1. No signature
  // -----------------------------------------------------------------------
  it('returns 400 with "No signature" when stripe-signature header is missing', async () => {
    // Override headers mock for this test to return null for stripe-signature
    const { headers } = await import('next/headers')
    vi.mocked(headers).mockResolvedValueOnce({
      get: vi.fn(() => null),
    } as never)

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { error: 'No signature' }, status: 400 }))
  })

  // -----------------------------------------------------------------------
  // 2. Invalid signature (constructEvent throws)
  // -----------------------------------------------------------------------
  it('returns 400 when constructEvent throws', async () => {
    mockConstructEvent.mockImplementationOnce(() => {
      throw new Error('Signature mismatch')
    })

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { error: 'Invalid signature' }, status: 400 }))
  })

  // -----------------------------------------------------------------------
  // 3. checkout.session.completed — updates subscription to active with pro
  // -----------------------------------------------------------------------
  it('handles checkout.session.completed and sets plan to pro', async () => {
    const chain = createChainMock()
    mockFrom.mockReturnValue(chain)

    mockConstructEvent.mockReturnValueOnce(
      makeEvent('checkout.session.completed', {
        metadata: { user_id: 'user-1', plan: 'pro' },
        subscription: 'sub_123',
      }),
    )

    mockSubscriptionsRetrieve.mockResolvedValueOnce({ customer: 'cus_expected',
      status: 'active',
      items: { data: [{ price: { id: 'price_pro_monthly' }, current_period_start: 1700000000, current_period_end: 1702592000 }] },
      start_date: 1700000000,
      ended_at: null,
    })

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(mockSubscriptionsRetrieve).toHaveBeenCalledWith('sub_123')
    expect(mockFrom).toHaveBeenCalledWith('subscriptions')
    expect(chain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        plan: 'pro',
        status: 'active',
        stripe_subscription_id: 'sub_123',
        stripe_price_id: 'price_pro_monthly',
        admin_override: false,
      }),
    )
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  // -----------------------------------------------------------------------
  // 4. checkout.session.completed with team plan — includes company_id
  // -----------------------------------------------------------------------
  it('handles checkout.session.completed with team plan and company_id', async () => {
    const chain = createChainMock()
    mockFrom.mockReturnValue(chain)

    mockConstructEvent.mockReturnValueOnce(
      makeEvent('checkout.session.completed', {
        metadata: { user_id: 'user-2', plan: 'team', company_id: 'comp-1' },
        subscription: 'sub_456',
      }),
    )

    mockSubscriptionsRetrieve.mockResolvedValueOnce({ customer: 'cus_expected',
      status: 'active',
      items: { data: [{ price: { id: 'price_team_monthly' }, current_period_start: 1700000000, current_period_end: 1702592000 }] },
      start_date: 1700000000,
      ended_at: 1702592000,
    })

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(chain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        plan: 'team',
        status: 'active',
        company_id: 'comp-1',
        current_period_end: new Date(1702592000 * 1000).toISOString(),
      }),
    )
  })

  // -----------------------------------------------------------------------
  // 5. checkout.session.completed without user_id — no DB update
  // -----------------------------------------------------------------------
  it('does nothing when checkout.session.completed has no user_id', async () => {
    mockConstructEvent.mockReturnValueOnce(
      makeEvent('checkout.session.completed', {
        metadata: {},
        subscription: 'sub_noop',
      }),
    )

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockSubscriptionsRetrieve).not.toHaveBeenCalled()
  })

  // -----------------------------------------------------------------------
  // 6. customer.subscription.updated — updates plan and status
  // -----------------------------------------------------------------------
  it('handles customer.subscription.updated and updates plan', async () => {
    // First call: lookup by stripe_customer_id → returns user_id
    const lookupChain = createChainMock({ user_id: 'user-3', stripe_subscription_id: 'sub_current' })
    // Second call: lookup current plan/pending_plan
    const currentSubChain = createChainMock({ plan: 'free', pending_plan: null })
    // Third call: the actual update
    const updateChain = createChainMock()

    let callIndex = 0
    mockFrom.mockImplementation(() => {
      callIndex++
      if (callIndex === 1) return lookupChain
      if (callIndex === 2) return currentSubChain
      return updateChain
    })

    mockConstructEvent.mockReturnValueOnce(
      makeEvent('customer.subscription.updated', {
        customer: 'cus_123',
        status: 'active',
        items: { data: [{ price: { id: 'price_pro_monthly' }, current_period_start: 1700000000, current_period_end: 1702592000 }] },
        start_date: 1700000000,
        ended_at: null,
        cancel_at_period_end: false,
      }),
    )

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(lookupChain.select).toHaveBeenCalledWith('user_id, stripe_subscription_id, updated_at')
    expect(lookupChain.eq).toHaveBeenCalledWith('stripe_customer_id', 'cus_123')
    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        plan: 'pro',
        status: 'active',
        stripe_price_id: 'price_pro_monthly',
        cancel_at_period_end: false,
        admin_override: false,
      }),
    )
    expect(updateChain.eq).toHaveBeenCalledWith('user_id', 'user-3')
  })

  // -----------------------------------------------------------------------
  // 7. customer.subscription.updated with cancel_at_period_end
  // -----------------------------------------------------------------------
  it('preserves cancel_at_period_end flag on subscription update', async () => {
    const lookupChain = createChainMock({ user_id: 'user-4', stripe_subscription_id: 'sub_current' })
    const currentSubChain = createChainMock({ plan: 'pro', pending_plan: null })
    const updateChain = createChainMock()

    let callIndex = 0
    mockFrom.mockImplementation(() => {
      callIndex++
      if (callIndex === 1) return lookupChain
      if (callIndex === 2) return currentSubChain
      return updateChain
    })

    mockConstructEvent.mockReturnValueOnce(
      makeEvent('customer.subscription.updated', {
        customer: 'cus_444',
        status: 'active',
        items: { data: [{ price: { id: 'price_pro_yearly' }, current_period_start: 1700000000, current_period_end: 1731536000 }] },
        start_date: 1700000000,
        ended_at: null,
        cancel_at_period_end: true,
      }),
    )

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({
        cancel_at_period_end: true,
      }),
    )
  })

  // -----------------------------------------------------------------------
  // 8. customer.subscription.deleted — sets plan to free, status canceled
  // -----------------------------------------------------------------------
  it('handles customer.subscription.deleted and resets to free/canceled', async () => {
    // First call: lookup by stripe_customer_id
    const lookupChain = createChainMock({ user_id: 'user-5', stripe_subscription_id: 'sub_current' })
    // Second call: the update
    const updateChain = createChainMock()

    let callIndex = 0
    mockFrom.mockImplementation(() => {
      callIndex++
      if (callIndex === 1) return lookupChain
      return updateChain
    })

    mockConstructEvent.mockReturnValueOnce(
      makeEvent('customer.subscription.deleted', {
        customer: 'cus_555',
      }),
    )

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(lookupChain.select).toHaveBeenCalledWith('user_id, stripe_subscription_id, updated_at')
    expect(lookupChain.eq).toHaveBeenCalledWith('stripe_customer_id', 'cus_555')
    expect(updateChain.update).toHaveBeenCalledWith({
      plan: 'free',
      status: 'canceled',
      stripe_event_created: 1700000000,
      stripe_subscription_id: null,
      stripe_price_id: null,
      cancel_at_period_end: false,
      admin_override: false,
    })
    expect(updateChain.eq).toHaveBeenCalledWith('user_id', 'user-5')
  })

  // -----------------------------------------------------------------------
  // 9. customer.subscription.deleted with unknown customer — no error
  // -----------------------------------------------------------------------
  it('does not error when subscription.deleted customer is not found', async () => {
    const lookupChain = createChainMock(null) // no matching row
    mockFrom.mockReturnValue(lookupChain)

    mockConstructEvent.mockReturnValueOnce(
      makeEvent('customer.subscription.deleted', {
        customer: 'cus_unknown',
      }),
    )

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    // update should never be called since sub lookup returned null
    expect(lookupChain.update).not.toHaveBeenCalled()
  })

  // -----------------------------------------------------------------------
  // 10. Unknown event type — returns { received: true }
  // -----------------------------------------------------------------------
  it('returns { received: true } for unknown event types', async () => {
    mockConstructEvent.mockReturnValueOnce(makeEvent('payment_intent.succeeded', { id: 'pi_999' }))

    const req = createMockRequest('{}')
    const res = await POST(req)

    expect(res).toEqual(expect.objectContaining({ data: { received: true }, status: 200 }))
    expect(mockFrom).not.toHaveBeenCalled()
  })
  it.each([{ data: null, error: null }, { data: null, error: { message: 'write failed' } }])('returns 500 for an unconfirmed database write', async result => {
    const chain = createChainMock()
    chain.maybeSingle.mockResolvedValue(result)
    mockFrom.mockReturnValue(chain)
    mockConstructEvent.mockReturnValueOnce(makeEvent('checkout.session.completed', {
      metadata: { user_id: 'user-1', plan: 'pro' }, subscription: 'sub_123',
    }))
    mockSubscriptionsRetrieve.mockResolvedValueOnce({ customer: 'cus_expected', status: 'active', items: { data: [{
      price: { id: 'price_pro_monthly' }, current_period_start: 1700000000, current_period_end: 1702592000,
    }] } })
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({ status: 500 }))
  })
  it('uses the billing period rather than subscription start/end and preserves trial status', async () => {
    const chain = createChainMock(); mockFrom.mockReturnValue(chain)
    mockConstructEvent.mockReturnValueOnce(makeEvent('checkout.session.completed', {
      metadata: { user_id: 'user-1', plan: 'pro' }, subscription: 'sub_123',
    }))
    mockSubscriptionsRetrieve.mockResolvedValueOnce({ customer: 'cus_expected', status: 'trialing', start_date: 1600000000, ended_at: null,
      items: { data: [{ price: { id: 'price_pro_monthly' }, current_period_start: 1700000000, current_period_end: 1702592000 }] } })
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({ status: 200 }))
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({status:'trialing',
      current_period_start: new Date(1700000000*1000).toISOString(), current_period_end: new Date(1702592000*1000).toISOString()}))
  })

  it.each(['customer.subscription.deleted', 'customer.subscription.updated'])('ignores stale %s for another subscription', async type => {
    const chain = createChainMock({ user_id:'user-1', stripe_subscription_id:'sub_new' })
    mockFrom.mockReturnValue(chain)
    mockConstructEvent.mockReturnValueOnce(makeEvent(type,{id:'sub_old',customer:'cus_expected'}))
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({status:200}))
    expect(chain.update).not.toHaveBeenCalled()
  })
  it('rejects a checkout whose retrieved subscription belongs to a different customer', async () => {
    const chain = createChainMock(); mockFrom.mockReturnValue(chain)
    mockConstructEvent.mockReturnValueOnce(makeEvent('checkout.session.completed',{
      metadata:{user_id:'user-1',plan:'pro'},subscription:'sub_123',customer:'cus_expected'}))
    mockSubscriptionsRetrieve.mockResolvedValueOnce({customer:'cus_other'})
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({status:500}))
    expect(chain.update).not.toHaveBeenCalled()
  })

  it('uses current Stripe state when an old same-second snapshot arrives', async () => {
    const lookup = createChainMock({user_id:'user-1',stripe_subscription_id:'sub_current'})
    const current = createChainMock({plan:'pro',pending_plan:null})
    const write = createChainMock()
    mockFrom.mockReturnValueOnce(lookup).mockReturnValueOnce(current).mockReturnValueOnce(write)
    mockConstructEvent.mockReturnValueOnce(makeEvent('customer.subscription.updated',{
      customer:'cus_expected',status:'active',items:{data:[{price:{id:'price_pro_monthly'}}]},
    }))
    mockSubscriptionsRetrieve.mockReset()
    mockSubscriptionsRetrieve.mockResolvedValueOnce({id:'sub_current',customer:'cus_expected',status:'unpaid',
      items:{data:[{price:{id:'price_pro_monthly'},current_period_start:1700000000,current_period_end:1702592000}]}})
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({status:200}))
    expect(write.update).toHaveBeenCalledWith(expect.objectContaining({plan:'free',status:'past_due'}))
  })

  it('does not restore paid access from a delayed checkout after cancellation', async () => {
    const chain=createChainMock();mockFrom.mockReturnValue(chain)
    mockConstructEvent.mockReturnValueOnce(makeEvent('checkout.session.completed',{
      metadata:{user_id:'user-1'},subscription:'sub_123'}))
    mockSubscriptionsRetrieve.mockResolvedValueOnce({customer:'cus_expected',status:'canceled',
      items:{data:[{price:{id:'price_pro_monthly'},current_period_start:1700000000,current_period_end:1702592000}]}})
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({status:200}))
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({plan:'free',status:'canceled'}))
    expect(chain.eq).toHaveBeenCalledWith('updated_at','2026-12-04T10:00:00Z')
  })

  it.each([
    {trackedCreated:200,incomingCreated:100,status:'active',expected:200,write:false},
    {trackedCreated:100,incomingCreated:200,status:'canceled',expected:200,write:true},
    {trackedCreated:100,incomingCreated:200,status:'active',expected:500,write:false},
    {trackedCreated:100,incomingCreated:100,status:'canceled',expected:200,write:true},
    {trackedCreated:100,incomingCreated:100,status:'canceled',multiple:true,expected:500,write:false},
    {trackedCreated:100,incomingCreated:100,status:'active',incomingStatus:'canceled',expected:200,write:false},
    {trackedCreated:100,incomingCreated:100,status:'active',expected:500,write:false},
  ])('handles replaced checkout identity: %j',async c=>{
    mockSubscriptionsList.mockReturnValue(c.multiple ? [{id:'sub_incoming'},{id:'other'}] : [{id:'sub_incoming'}])
    const chain=createChainMock({stripe_subscription_id:'sub_tracked'});mockFrom.mockReturnValue(chain)
    mockConstructEvent.mockReturnValueOnce(makeEvent('checkout.session.completed',{metadata:{user_id:'user-1'},subscription:'sub_incoming'}))
    mockSubscriptionsRetrieve.mockResolvedValueOnce({customer:'cus_expected',created:c.incomingCreated,status:c.incomingStatus ?? 'active',
      items:{data:[{price:{id:'price_pro_monthly'},current_period_start:1700000000,current_period_end:1702592000}]}})
      .mockResolvedValueOnce({customer:'cus_expected',created:c.trackedCreated,status:c.status})
    expect(await POST(createMockRequest('{}'))).toEqual(expect.objectContaining({status:c.expected}))
    if(c.write) expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({stripe_subscription_id:'sub_incoming'}))
    else expect(chain.update).not.toHaveBeenCalled()
  })

})
