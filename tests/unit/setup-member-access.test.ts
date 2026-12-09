import {beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({rpc:vi.fn(),admin:vi.fn(),getUser:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:m.getUser}})}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:m.admin}))
import {POST} from '@/app/api/auth/setup-member/route'
const req=(data:unknown={})=>new Request('http://localhost/api/auth/setup-member',{method:'POST',body:JSON.stringify(data)})
beforeEach(()=>{vi.clearAllMocks();m.admin.mockReturnValue({rpc:m.rpc});m.getUser.mockResolvedValue({data:{user:{id:'test'}}})})
it.each([{data:null,error:{code:'42501'},status:403},{data:null,error:{message:'unavailable'},status:500},{data:null,error:null,status:500},{data:{ok:false},error:null,status:500}])('requires confirmed authorized completion ($status)',async({data,error,status})=>{
 m.rpc.mockResolvedValue({data,error});expect((await POST(req())).status).toBe(status)
})
it('rejects invalid input without privileged access',async()=>{
 expect((await POST(req({phone:{bad:true}}))).status).toBe(400);expect(m.admin).not.toHaveBeenCalled()
})
it('only passes authenticated identity and allowed personal fields',async()=>{
 m.rpc.mockResolvedValue({data:{ok:true},error:null})
 expect((await POST(req({user_id:'other',company_id:'other-company',full_name:'Test',phone:'123'}))).status).toBe(200)
 expect(m.rpc).toHaveBeenCalledWith('complete_member_setup',{p_user_id:'test',p_payload:{full_name:'Test',phone:'123'}})
})
it('reports transport failure without claiming successful setup',async()=>{
 m.rpc.mockRejectedValue(new Error('offline'));expect((await POST(req())).status).toBe(500)
})
