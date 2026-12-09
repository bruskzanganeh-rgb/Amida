import {beforeEach, expect, it, vi} from 'vitest'
const m=vi.hoisted(()=>({from:vi.fn(),retrieve:vi.fn(),list:vi.fn(),save:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:m.from})}))
vi.mock('@/lib/stripe',()=>({getStripe:()=>({subscriptions:{retrieve:m.retrieve,list:m.list}}),getPlanFromPriceId:()=> 'pro'}))
vi.mock('@/lib/save-subscription',()=>({saveSubscription:m.save}))
import {POST} from '@/app/api/stripe/sync/route'
const row={stripe_customer_id:'cus',stripe_subscription_id:'sub',admin_override:false,updated_at:'2026-12-04T10:00:00Z'}
const stripeSub={id:'sub',customer:'cus',status:'active',cancel_at_period_end:false,items:{data:[{price:{id:'price'},current_period_start:100,current_period_end:200}]}}
function stored(data:unknown,error:unknown=null){m.from.mockReturnValue({select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),single:async()=>({data,error})})}
beforeEach(()=>{vi.clearAllMocks();m.list.mockReturnValue([]);stored(row);m.retrieve.mockResolvedValue(stripeSub);m.save.mockResolvedValue(undefined)})
it('does not confuse read failure with absent customer',async()=>{stored(null,{message:'failed'});expect((await POST()).status).toBe(503);expect(m.retrieve).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()})
it.each(['past_due','canceled','unpaid'])('syncs tracked %s without retaining paid access',async status=>{m.retrieve.mockResolvedValue({...stripeSub,status});expect((await POST()).status).toBe(200);expect(m.save).toHaveBeenCalledWith('user',expect.objectContaining({plan:'free',status:status==='unpaid'?'past_due':status}),row.updated_at)})
it('preserves trial status and paid plan',async()=>{m.retrieve.mockResolvedValue({...stripeSub,status:'trialing'});expect((await POST()).status).toBe(200);expect(m.save).toHaveBeenCalledWith('user',expect.objectContaining({plan:'pro',status:'trialing'}),row.updated_at)})
it('refuses another customer subscription',async()=>{m.retrieve.mockResolvedValue({...stripeSub,customer:'other'});expect((await POST()).status).toBe(503);expect(m.save).not.toHaveBeenCalled()})
it('reports write failure',async()=>{m.save.mockRejectedValue(new Error('write failed'));expect((await POST()).status).toBe(503)})
it('refuses ambiguous checkout recovery',async()=>{stored({...row,stripe_subscription_id:null});m.list.mockReturnValue((async function*(){yield stripeSub;yield {...stripeSub,id:'second'}})());expect((await POST()).status).toBe(409);expect(m.save).not.toHaveBeenCalled()})

it('passes the originally read version to prevent overwriting a concurrent change',async()=>{
 expect((await POST()).status).toBe(200)
 expect(m.save).toHaveBeenCalledWith('user',expect.any(Object),row.updated_at)
})

it('recovers the sole current replacement when the tracked contract has ended', async () => {
  m.retrieve.mockResolvedValue({...stripeSub,status:'canceled'})
  m.list.mockReturnValue([{...stripeSub,id:'replacement'}])
  expect((await POST()).status).toBe(200)
  expect(m.save).toHaveBeenCalledWith('user',expect.objectContaining({plan:'pro',stripe_subscription_id:'replacement'}),row.updated_at)
})
