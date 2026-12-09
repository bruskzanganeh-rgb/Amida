import { expect, it, vi } from 'vitest'
import { getEffectiveSubscription } from '@/lib/effective-subscription'
import type { createAdminClient } from '@/lib/supabase/admin'
function client(results: unknown[]) {
 const queries: Record<string, ReturnType<typeof vi.fn>>[]=[]
 const from=vi.fn(() => {
   const q: Record<string, ReturnType<typeof vi.fn>>={}
   for(const method of ['select','eq','is']) q[method]=vi.fn(()=>q)
   q.maybeSingle=vi.fn().mockResolvedValue(results.shift());queries.push(q);return q
 })
 return {admin:{from} as unknown as ReturnType<typeof createAdminClient>, queries}
}
const result=(data:unknown)=>({data,error:null})
it.each([
 ['active', 'team'], ['trialing', 'team'], ['canceled','free'], ['past_due','free'],
])('member follows company status %s',async(status,expected)=>{
 const {admin}=client([result({user_id:'member',plan:'team',status:'active'}),result({company_id:'company',role:'member'}),result({user_id:'owner'}),result({plan:'team',status})])
 const r=await getEffectiveSubscription('member',admin)
 expect(r.plan).toBe(expected);expect(r.subscription?.user_id).toBe('member')
})
it('preserves a personal Pro purchase after company downgrade',async()=>{
 const {admin}=client([result({plan:'pro',status:'active',stripe_subscription_id:'own'}),result({company_id:'company',role:'member'}),result({user_id:'owner'}),result({plan:'free',status:'active'})])
 expect((await getEffectiveSubscription('member',admin)).plan).toBe('pro')
})
it('does not retain synthetic Business after removal',async()=>{
 const {admin,queries}=client([result({plan:'team',status:'active'}),result(null)])
 expect((await getEffectiveSubscription('member',admin)).plan).toBe('free')
 expect(queries[1].is).toHaveBeenCalledWith('removed_at',null)
})
it('does not silently grant a plan after a database error',async()=>{
 const {admin}=client([{data:null,error:{message:'unavailable'}},result(null)])
 await expect(getEffectiveSubscription('member',admin)).rejects.toThrow()
})

it.each([null,'invalid','2000-01-01T00:00:00Z'])('denies expired or unverifiable personal Apple period %s',async end=>{
 const {admin}=client([result({plan:'pro',status:'active',payment_provider:'apple',current_period_end:end}),result(null)])
 expect((await getEffectiveSubscription('member',admin)).plan).toBe('free')
})
it('preserves personal Pro when inherited Apple Business expires',async()=>{
 const {admin}=client([result({plan:'pro',status:'active',payment_provider:'stripe'}),result({company_id:'company',role:'member'}),result({user_id:'owner'}),result({plan:'team',status:'active',payment_provider:'apple',current_period_end:'2000-01-01T00:00:00Z'})])
 expect((await getEffectiveSubscription('member',admin)).plan).toBe('pro')
})
it('inherits unexpired Apple Business without exposing owner billing data',async()=>{
 const {admin}=client([result({user_id:'member',plan:'free',status:'active'}),result({company_id:'company',role:'member'}),result({user_id:'owner'}),result({plan:'team',status:'active',payment_provider:'apple',current_period_end:'2099-01-01T00:00:00Z'})])
 const value=await getEffectiveSubscription('member',admin)
 expect(value.plan).toBe('team');expect(value.subscription?.user_id).toBe('member')
})
it('preserves an explicit admin override despite expired Apple period',async()=>{
 const {admin}=client([result({plan:'pro',status:'active',payment_provider:'apple',admin_override:true,current_period_end:null}),result(null)])
 expect((await getEffectiveSubscription('member',admin)).plan).toBe('pro')
})
