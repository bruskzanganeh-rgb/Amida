import {beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({from:vi.fn(),deleteUser:vi.fn(),workflow:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'test-user'}}})}})}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:m.from,auth:{admin:{deleteUser:m.deleteUser}}})}))
vi.mock('@/lib/account-deletion-server',()=>({deleteAccountSafely:m.workflow}))
import {DELETE} from '@/app/api/account/route'
function query(result:unknown){return {select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),limit:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue(result),then:(resolve:(value:unknown)=>unknown)=>Promise.resolve(resolve(result))}}
beforeEach(()=>vi.clearAllMocks())
it('does not start deletion after membership read failure',async()=>{
 m.from.mockReturnValue(query({data:null,error:{message:'unavailable'}}))
 expect((await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))).status).toBe(500)
 expect(m.from).toHaveBeenCalledTimes(1);expect(m.deleteUser).not.toHaveBeenCalled()
})
it.each([{count:null,error:null},{count:null,error:{message:'unavailable'}}])('does not start deletion with unknown company size',async(result)=>{
 m.from.mockReturnValueOnce(query({data:[{company_id:'company',role:'owner',removed_at:null}],error:null})).mockReturnValueOnce(query(result))
 expect((await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))).status).toBe(500)
 expect(m.from).toHaveBeenCalledTimes(2);expect(m.deleteUser).not.toHaveBeenCalled()
})

it('stops an owner with other members before data or billing deletion',async()=>{
 m.from.mockReturnValueOnce(query({data:[{company_id:'company',role:'owner',removed_at:null}],error:null})).mockReturnValueOnce(query({count:2,error:null}))
 const response=await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}));expect(response.status).toBe(409);expect((await response.json()).code).toBe('company_ownership_required')
 expect(m.from).toHaveBeenCalledTimes(2);expect(m.deleteUser).not.toHaveBeenCalled()
})
it('stops when subscription lookup fails rather than treating it as Free',async()=>{
 m.from.mockReturnValueOnce(query({data:null,error:null})).mockReturnValueOnce(query({data:null,error:{message:'unavailable'}}))
 expect((await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))).status).toBe(500);expect(m.from).toHaveBeenCalledTimes(2);expect(m.deleteUser).not.toHaveBeenCalled()
})
it.each([{stripe_subscription_id:'sub_test',payment_provider:'stripe',status:'active'},{stripe_subscription_id:'sub_test',payment_provider:'stripe',status:'canceled'},{stripe_subscription_id:null,payment_provider:'apple',status:'active'}])('preserves billing references until external state is verified %j',async subscription=>{
 m.from.mockReturnValueOnce(query({data:null,error:null})).mockReturnValueOnce(query({data:subscription,error:null}))
 const response=await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}));expect(response.status).toBe(409);expect((await response.json()).code).toBe('billing_verification_required')
 expect(m.from).toHaveBeenCalledTimes(2);expect(m.deleteUser).not.toHaveBeenCalled()
})

it('delegates eligible account to the recoverable workflow and propagates failure',async()=>{
 m.from.mockReturnValue(query({data:null,error:null}))
 m.workflow.mockRejectedValueOnce(new Error('purge failed'))
 expect((await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))).status).toBe(500)
 expect(m.workflow).toHaveBeenCalledTimes(1)
 expect(m.deleteUser).not.toHaveBeenCalled()
})
it('returns success only after the workflow completes',async()=>{
 m.from.mockReturnValue(query({data:null,error:null}));m.workflow.mockResolvedValueOnce('completed')
 const result=await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}));expect(result.status).toBe(200);expect(await result.json()).toEqual({ok:true})
})
it('returns a retryable conflict when another deletion holds the lease',async()=>{
 m.from.mockReturnValue(query({data:null,error:null}));m.workflow.mockResolvedValueOnce('busy')
 expect((await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))).status).toBe(409)
})

it.each([
 [{company_id:'company',role:'owner',removed_at:'2026-01-01'}],
 [{company_id:'new',role:'owner',removed_at:null},{company_id:'old',role:'member',removed_at:'2026-01-01'}],
])('protects current and historical team data before starting billing or deletion',async(...memberships)=>{
 const lookup=query({data:memberships,error:null})
 m.from.mockReturnValueOnce(lookup)
 const response=await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))
 expect(response.status).toBe(409)
 expect((await response.json()).code).toBe('shared_data_review_required')
 expect(lookup.is).not.toHaveBeenCalled()
 expect(m.from).toHaveBeenCalledTimes(1)
 expect(m.workflow).not.toHaveBeenCalled()
})

it('rejects a stale page targeting a different account',async()=>{
 const result=await DELETE(new Request('http://localhost/api/account',{method:'DELETE',headers:{'X-Amida-Account':'other'}}))
 expect(result.status).toBe(409);expect(m.from).not.toHaveBeenCalled();expect(m.workflow).not.toHaveBeenCalled()
})

it('passes explicit Apple billing acknowledgment into the durable deletion workflow',async()=>{
 m.from.mockReturnValueOnce(query({data:null,error:null})).mockReturnValueOnce(query({data:{payment_provider:'apple',apple_transaction_id:'123'},error:null}))
 m.workflow.mockResolvedValueOnce('completed')
 const result=await DELETE(new Request('http://localhost/api/account',{method:'DELETE',headers:{'X-Amida-Apple-Billing':'continues-until-cancelled'}}))
 expect(result.status).toBe(200);expect(m.workflow.mock.calls[0][3]).toBe(true)
})

it('keeps the account open when a shared outlay has no payer name yet', async () => {
 m.from.mockReturnValueOnce(query({data:[{company_id:'company',role:'member',full_name:'  '}],error:null}))
   .mockReturnValueOnce(query({count:1,error:null}))
 const response=await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))
 expect(response.status).toBe(409)
 expect((await response.json()).code).toBe('reimbursement_name_required')
 expect(m.workflow).not.toHaveBeenCalled()
})

it.each([null, '2026-01-01'])('allows a named member to use the retention workflow (removed_at %s)', async (removed_at) => {
 m.from.mockReturnValueOnce(query({data:[{company_id:'company',role:'member',full_name:'Test Musician',removed_at}],error:null}))
   .mockReturnValueOnce(query({data:null,error:null}))
 m.workflow.mockResolvedValueOnce('completed')
 const response=await DELETE(new Request('http://localhost/api/account',{method:'DELETE'}))
 expect(response.status).toBe(200)
 expect(m.workflow).toHaveBeenCalledTimes(1)
})
