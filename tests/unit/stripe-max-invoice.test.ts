import { afterEach, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recordPaidMaxInvoice } from '@/lib/stripe-max-invoice'

afterEach(() => vi.unstubAllEnvs())

const line = {
  pricing: {price_details: {price:'price_max'}}, parent:{subscription_item_details:{subscription_item:'item'}},
  quantity:1, amount:12000, period:{end:1800000000},
}
async function run(status: string, lines = [line], paginated = false) {
  vi.stubEnv('STRIPE_TEAM_MAX_MONTHLY_PRICE_ID', 'price_max')
  const rpc = vi.fn().mockResolvedValue({data:true,error:null})
  const invoice = {id:'in_test', status, customer:'customer', parent:{subscription_details:{subscription:'contract'}},
    lines:{has_more:paginated, data:paginated ? [] :lines}}
  const stripe = {invoices:{listLineItems: () => lines}}
  await recordPaidMaxInvoice(stripe as unknown as Stripe, {rpc} as unknown as SupabaseClient, invoice as unknown as Stripe.Invoice)
  return rpc
}
it('records the paid Max line and its own end date even on a later page', async () => {
  const rpc = await run('paid',[line],true)
  expect(rpc).toHaveBeenCalledWith('record_paid_max_period',{
    p_contract:'contract', p_customer:'customer',p_price:'price_max',p_end:new Date(1800000000000).toISOString(),
  })
})
it('ignores open invoices, other plans and credits removing Max', async () => {
  expect(await run('open')).not.toHaveBeenCalled()
  expect(await run('paid',[{...line,amount:-12000},{...line,pricing:{price_details:{price:'price_standard'}}}])).not.toHaveBeenCalled()
})

it('does not count the zero-value trial line at owner transfer as a new paid period', async () => {
  expect(await run('paid', [{...line, amount:0}])).not.toHaveBeenCalled()
})

it('records an annual Max payment with the annual price identity', async () => {
  vi.stubEnv('STRIPE_TEAM_MAX_YEARLY_PRICE_ID','price_max_year')
  const annual={...line,pricing:{price_details:{price:'price_max_year'}},amount:249000,period:{end:1831536000}}
  const rpc=await run('paid',[annual])
  expect(rpc).toHaveBeenCalledWith('record_paid_max_period',{
    p_contract:'contract',p_customer:'customer',p_price:'price_max_year',p_end:new Date(1831536000000).toISOString(),
  })
})
