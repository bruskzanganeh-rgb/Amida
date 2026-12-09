import type Stripe from 'stripe'
import { expect, it, vi } from 'vitest'
import { createOrReuseCheckout } from '@/lib/stripe-checkout'
const params={customer:'cus_test',mode:'subscription' as const,line_items:[{price:'price_pro',quantity:1}]}
function mock(previous:unknown){
 const sessions={list:vi.fn().mockResolvedValue({data:previous?[previous]:[]}),listLineItems:vi.fn().mockResolvedValue({data:[{price:{id:'price_pro'}}]}),expire:vi.fn().mockResolvedValue({}),create:vi.fn().mockResolvedValue({id:'new',url:'test'})}
 const subscriptions={retrieve:vi.fn().mockResolvedValue({status:'active'})}
 return {sessions,subscriptions,stripe:{checkout:{sessions},subscriptions} as unknown as Stripe}
}
it('reuses an open checkout with the same price',async()=>{
 const m=mock({id:'old',status:'open',url:'existing'})
 expect((await createOrReuseCheckout(m.stripe,params,'user')).url).toBe('existing')
 expect(m.sessions.create).not.toHaveBeenCalled();expect(m.sessions.expire).not.toHaveBeenCalled()
})
it('expires a different-price checkout before creating a replacement',async()=>{
 const m=mock({id:'old',status:'open',url:'existing'});m.sessions.listLineItems.mockResolvedValue({data:[{price:{id:'other'}}]})
 await createOrReuseCheckout(m.stripe,params,'user')
 expect(m.sessions.expire).toHaveBeenCalledWith('old')
 expect(m.sessions.create).toHaveBeenCalledWith(params,{idempotencyKey:'amida-checkout-user-cus_test-old'})
 expect(m.sessions.expire.mock.invocationCallOrder[0]).toBeLessThan(m.sessions.create.mock.invocationCallOrder[0])
})
it('does not create another checkout if expiration fails',async()=>{
 const m=mock({id:'old',status:'open'});m.sessions.listLineItems.mockResolvedValue({data:[]});m.sessions.expire.mockRejectedValue(new Error('Already completed'))
 await expect(createOrReuseCheckout(m.stripe,params,'user')).rejects.toThrow()
 expect(m.sessions.create).not.toHaveBeenCalled()
})
it('concurrent first attempts use the same idempotency key',async()=>{
 const m=mock(null)
 await Promise.all([createOrReuseCheckout(m.stripe,params,'user'),createOrReuseCheckout(m.stripe,params,'user')])
 expect(m.sessions.create.mock.calls[0][1]).toEqual(m.sessions.create.mock.calls[1][1])
})
it('checks Stripe for an existing purchase even before its webhook arrives',async()=>{
 const m=mock({id:'old',status:'complete',subscription:'sub_existing'})
 await expect(createOrReuseCheckout(m.stripe,params,'user')).rejects.toThrow()
 expect(m.sessions.create).not.toHaveBeenCalled()
})

it('replaces an ordinary checkout when the same price is requested with a free trial', async () => {
  const m = mock({ id: 'old', status: 'open', url: 'existing' })
  await createOrReuseCheckout(m.stripe, { ...params, subscription_data: { trial_period_days: 14 } }, 'user')
  expect(m.sessions.expire).toHaveBeenCalledWith('old')
  expect(m.sessions.create).toHaveBeenCalledOnce()
})

it('starts an independent checkout attempt for a replacement Stripe customer', async () => {
  const m = mock(null)
  await createOrReuseCheckout(m.stripe, params, 'user')
  await createOrReuseCheckout(m.stripe, { ...params, customer: 'cus_replacement' }, 'user')
  expect(m.sessions.create.mock.calls[0][1]).not.toEqual(m.sessions.create.mock.calls[1][1])
})

it('stops an old checkout worker before it changes a newer session', async () => {
 const m = mock({id:'current',status:'open',url:'current-url'})
 m.sessions.listLineItems.mockResolvedValue({data:[{price:{id:'other'}}]})
 const expired = vi.fn().mockRejectedValue(new Error('Preparation expired'))
 await expect(createOrReuseCheckout(m.stripe,params,'user',expired)).rejects.toThrow('expired')
 expect(m.sessions.expire).not.toHaveBeenCalled()
 expect(m.sessions.create).not.toHaveBeenCalled()
})

it('requires a current reservation immediately before opening a fresh session', async () => {
 const m = mock(null)
 await expect(createOrReuseCheckout(m.stripe,params,'user',async () => { throw new Error('Expired') })).rejects.toThrow('Expired')
 expect(m.sessions.create).not.toHaveBeenCalled()
})
