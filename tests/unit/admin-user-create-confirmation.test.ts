import {beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({verify:vi.fn(),setup:vi.fn(),register:vi.fn(),resolve:vi.fn(),log:vi.fn(),create:vi.fn(),invite:vi.fn(),membership:vi.fn()}))
vi.mock('@/lib/admin',()=>({verifyAdmin:m.verify}))
vi.mock('@/lib/admin-user-setup',()=>({initializeAdminUser:m.setup,registerAdminSetup:m.register,resolveRejectedAdminSetup:m.resolve}))
vi.mock('@/lib/activity',()=>({logActivity:m.log}))
import {POST as createUser} from '@/app/api/admin/users/route'
import {POST as createMember} from '@/app/api/admin/users/[id]/invite-member/route'
const client={auth:{admin:{createUser:m.create,inviteUserByEmail:m.invite}},from:()=>{const q:any={};for(const k of ['select','eq','is'])q[k]=()=>q;q.maybeSingle=m.membership;return q}}
beforeEach(()=>{
 vi.clearAllMocks();m.verify.mockResolvedValue({userId:'admin',supabase:client});m.setup.mockResolvedValue(true);m.register.mockResolvedValue(true)
 m.create.mockResolvedValue({data:{user:{id:'new-user'}},error:null});m.invite.mockResolvedValue({data:{user:{id:'new-user'}},error:null})
 m.membership.mockResolvedValue({data:{company_id:'company'},error:null})
})
const request=(mode:string)=>new Request('http://localhost/api/admin/users',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'new@example.invalid',password:'test-password',mode})})
it.each(['create','invite'])('does not claim success or log completion when %s setup is unconfirmed',async mode=>{
 m.setup.mockResolvedValue(false)
 const response=await createUser(request(mode));expect(response.status).toBe(503)
 expect(await response.json()).toMatchObject({setupIncomplete:true,userId:'new-user'})
 expect(m.log).not.toHaveBeenCalled()
 expect(mode==='create'?m.create:m.invite).toHaveBeenCalledTimes(1)
})
it('reports confirmed setup and logs completion',async()=>{
 const response=await createUser(request('create'));expect(response.status).toBe(200)
 expect(await response.json()).toMatchObject({success:true,userId:'new-user'})
 expect(m.log).toHaveBeenCalledTimes(1)
})
it('stops before creating auth identity when membership lookup fails',async()=>{
 m.membership.mockResolvedValue({data:null,error:{message:'unavailable'}})
 const response=await createMember(request('create') as any,{params:Promise.resolve({id:'owner'})})
 expect(response.status).toBe(503);expect(m.create).not.toHaveBeenCalled();expect(m.setup).not.toHaveBeenCalled()
})
it('does not claim member setup succeeded after a failed transaction',async()=>{
 m.setup.mockResolvedValue(false)
 const response=await createMember(request('create') as any,{params:Promise.resolve({id:'owner'})})
 expect(response.status).toBe(503);expect(m.log).not.toHaveBeenCalled()
 expect(m.setup).toHaveBeenCalledWith(client,expect.objectContaining({ownerUserId:'owner'}))
})

it('does not create or invite an identity without a confirmed durable request',async()=>{
 m.register.mockResolvedValue(false)
 for(const mode of ['create','invite']) expect((await createUser(request(mode))).status).toBe(503)
 expect(m.create).not.toHaveBeenCalled();expect(m.invite).not.toHaveBeenCalled()
})
it('binds authentication metadata to the recorded recovery request',async()=>{
 await createUser(request('create'))
 const recorded=m.register.mock.calls[0][1]
 expect(recorded).toMatchObject({adminId:'admin',email:'new@example.invalid',mode:'create'})
 expect(m.create.mock.calls[0][0].user_metadata.amida_admin_request_id).toBe(recorded.requestId)
})
