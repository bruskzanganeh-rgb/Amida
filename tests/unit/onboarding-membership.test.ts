import {beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({rpc:vi.fn(),getUser:vi.fn(),activity:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:m.getUser}})}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc:m.rpc})}))
vi.mock('@/lib/activity',()=>({logActivity:m.activity}))
import {POST} from '@/app/api/onboarding/complete/route'
const request=(body=JSON.stringify({company_info:{company_name:'Test'},gig_types:[{name:'Concert',vat_rate:12}]}))=>new Request('http://localhost/api/onboarding/complete',{method:'POST',body})
beforeEach(()=>{vi.clearAllMocks();m.getUser.mockResolvedValue({data:{user:{id:'current-user'}}})})
it('rejects malformed JSON without touching company data',async()=>{
 expect((await POST(request('{'))).status).toBe(400);expect(m.rpc).not.toHaveBeenCalled()
})
it('requires authenticated identity',async()=>{
 m.getUser.mockResolvedValue({data:{user:null}});expect((await POST(request())).status).toBe(401);expect(m.rpc).not.toHaveBeenCalled()
})
it.each([{data:null,error:null},{data:{ok:false},error:null},{data:null,error:{message:'membership failure'}}])('does not report success for unconfirmed transaction %j',async result=>{
 m.rpc.mockResolvedValue(result);expect((await POST(request())).status).toBe(500);expect(m.activity).not.toHaveBeenCalled()
})
it('passes only authenticated user identity and validated data to the transaction',async()=>{
 m.rpc.mockResolvedValue({data:{ok:true,replayed:false},error:null});expect((await POST(request(JSON.stringify({user_id:'other-user',company_info:{company_name:'Test'}})))).status).toBe(200)
 expect(m.rpc).toHaveBeenCalledWith('complete_onboarding',{p_user_id:'current-user',p_payload:{company_info:{company_name:'Test'}}});expect(m.activity).toHaveBeenCalledTimes(1)
})
it('returns success for committed retry without duplicate activity',async()=>{
 m.rpc.mockResolvedValue({data:{ok:true,replayed:true},error:null});expect((await POST(request())).status).toBe(200);expect(m.activity).not.toHaveBeenCalled()
})
it('turns transport failure into retryable failure instead of completion',async()=>{
 m.rpc.mockRejectedValue(new Error('offline'));expect((await POST(request())).status).toBe(500)
})

it('returns a clear conflict for changed input after setup was completed without logging another completion',async()=>{
 m.rpc.mockResolvedValue({data:null,error:{code:'P0001',message:'ONBOARDING_ALREADY_COMPLETED'}})
 const response=await POST(request());expect(response.status).toBe(409)
 expect((await response.json()).code).toBe('already_completed');expect(m.activity).not.toHaveBeenCalled()
})
