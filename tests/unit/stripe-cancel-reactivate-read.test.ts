import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({data:null as unknown,error:null as unknown,retrieve:vi.fn(),update:vi.fn(),save:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:()=>({select(){return this},eq(){return this},single:async()=>({data:m.data,error:m.error})})})}))
vi.mock('@/lib/stripe',()=>({getStripe:()=>({subscriptions:{retrieve:m.retrieve,update:m.update}})}))
vi.mock('@/lib/save-subscription',()=>({saveSubscription:m.save}))
import {POST as cancel} from '@/app/api/stripe/cancel/route'
import {POST as reactivate} from '@/app/api/stripe/reactivate/route'
beforeEach(()=>{vi.clearAllMocks();m.data=null;m.error=null;m.retrieve.mockResolvedValue({customer:'cus'});m.update.mockResolvedValue({});m.save.mockResolvedValue(undefined)})
it.each([['cancel',cancel],['reactivate',reactivate]] as const)('%s does not mutate on a failed or missing subscription read',async(_name,call)=>{
 for(const error of [null,{message:'database unavailable'}]){
  m.error=error
  expect((await call()).status).toBe(503)
  expect(m.update).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()
 }
})
it('preserves explicit cancellation of a successfully loaded non-Stripe subscription',async()=>{
 m.data={stripe_subscription_id:null};expect((await cancel()).status).toBe(200)
 expect(m.save).toHaveBeenCalledWith('user',{plan:'free',status:'active',cancel_at_period_end:false})
})
it.each([['cancel',cancel,true],['reactivate',reactivate,false]] as const)('%s preserves normal Stripe changes',async(_name,call,value)=>{
 m.data={stripe_subscription_id:'sub',stripe_customer_id:'cus'};expect((await call()).status).toBe(200)
 expect(m.update).toHaveBeenCalledWith('sub',{cancel_at_period_end:value})
 expect(m.save).toHaveBeenCalledWith('user',{cancel_at_period_end:value})
})

it.each([['cancel',cancel],['reactivate',reactivate]] as const)('%s rejects wrong customer and handles provider/write failures',async(_name,call)=>{
 m.data={stripe_subscription_id:'sub',stripe_customer_id:'cus'}
 m.retrieve.mockResolvedValue({customer:'another'})
 expect((await call()).status).toBe(409);expect(m.update).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()
 m.retrieve.mockRejectedValue(new Error('provider failed'))
 expect((await call()).status).toBe(503);expect(m.save).not.toHaveBeenCalled()
 m.retrieve.mockResolvedValue({customer:'cus'});m.update.mockRejectedValue(new Error('update failed'))
 expect((await call()).status).toBe(503);expect(m.save).not.toHaveBeenCalled()
 m.update.mockResolvedValue({});m.save.mockRejectedValue(new Error('write failed'))
 expect((await call()).status).toBe(503)
})
