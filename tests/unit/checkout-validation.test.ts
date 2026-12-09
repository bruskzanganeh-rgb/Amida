vi.mock('@/lib/purchase-reservation', () => ({ purchaseReservation: vi.fn().mockResolvedValue(true), refreshStripeCheckout: vi.fn().mockResolvedValue(undefined) }))
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({from:vi.fn(),stripe:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'caller'}}})},from:m.from})}))
vi.mock('@/lib/stripe',()=>({getStripe:m.stripe}))
vi.mock('@/lib/rate-limit',()=>({rateLimit:()=>({success:true}),rateLimitResponse:vi.fn()}))
import { POST } from '@/app/api/stripe/create-checkout/route'
import { checkoutPlan, subscriptionPlan } from '@/lib/stripe-prices'
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('STRIPE_PRO_MONTHLY_PRICE_ID','price_pro');vi.stubEnv('STRIPE_TEAM_MONTHLY_PRICE_ID','price_team')})
afterEach(()=>vi.unstubAllEnvs())
const post=(body:unknown)=>POST(new Request('http://localhost/api/stripe/create-checkout',{method:'POST',body:JSON.stringify(body)}))
it.each([{priceId:'unknown',plan:'pro'},{priceId:'price_team',plan:'pro'},{priceId:'price_pro',plan:'team'}])('rejects unknown/mismatched prices before Stripe',async body=>{
 expect((await post(body)).status).toBe(400);expect(m.stripe).not.toHaveBeenCalled();expect(m.from).not.toHaveBeenCalled()
})
it('rejects ambiguous price configuration',()=>{
 expect(checkoutPlan('same',{STRIPE_PRO_MONTHLY_PRICE_ID:'same',STRIPE_TEAM_MONTHLY_PRICE_ID:'same'})).toBeNull()
})
it.each([{data:null,error:null,status:403},{data:{role:'member'},error:null,status:403},{data:null,error:{message:'unavailable'},status:500}])('requires verified active owner before Stripe ($status)',async({data,error,status})=>{
 const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data,error})};m.from.mockReturnValue(q)
 expect((await post({priceId:'price_team',plan:'team'})).status).toBe(status)
 expect(q.is).toHaveBeenCalledWith('removed_at',null);expect(m.stripe).not.toHaveBeenCalled()
})
it('does not create another checkout for an existing active subscription',async()=>{
 const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),single:vi.fn().mockResolvedValue({data:{stripe_subscription_id:'sub_existing',status:'active'},error:null})};m.from.mockReturnValue(q)
 expect((await post({priceId:'price_pro',plan:'pro'})).status).toBe(409);expect(m.stripe).not.toHaveBeenCalled()
})

it.each([
 { failure: { code: 'idempotency_key_in_use', message: 'internal Stripe details' }, status: 409, code: 'checkout_in_progress' },
 { failure: new Error('secret upstream diagnostic'), status: 503, code: 'checkout_unavailable' },
])('returns a safe retry response for checkout failures ($code)', async ({failure,status,code})=>{
 const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),single:vi.fn().mockResolvedValue({data:{stripe_customer_id:'cus_test',stripe_subscription_id:null,status:'active'},error:null})};m.from.mockReturnValue(q)
 m.stripe.mockReturnValue({checkout:{sessions:{list:vi.fn().mockRejectedValue(failure)}}})
 const response=await post({priceId:'price_pro',plan:'pro'})
 expect(response.status).toBe(status)
 const body=await response.json()
 expect(body.code).toBe(code)
 expect(body.url).toBeUndefined()
 expect(JSON.stringify(body)).not.toMatch(/secret|internal Stripe/)
 if(status===409) expect(response.headers.get('Retry-After')).toBe('2')
})

it('recognizes existing subscriptions at former prices and limits checkout to current prices', () => {
  const env = { STRIPE_TEAM_LEGACY_PRICE_IDS: 'price_old_team', STRIPE_TEAM_MONTHLY_PRICE_ID: 'price_current_team' }
  expect(subscriptionPlan('price_old_team', env)).toBe('team')
  expect(checkoutPlan('price_old_team', env)).toBeNull()
  expect(checkoutPlan('price_current_team', env)).toBe('team')
  expect(subscriptionPlan('price_old_team', { ...env, STRIPE_PRO_MONTHLY_PRICE_ID: 'price_old_team' })).toBeNull()
})
