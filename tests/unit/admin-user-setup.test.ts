import {expect,it,vi} from 'vitest'
import {initializeAdminUser,registerAdminSetup,resolveRejectedAdminSetup} from '@/lib/admin-user-setup'
const input={adminId:'admin',userId:'new-user',email:'new@example.invalid'}
it('requires an explicitly confirmed setup',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:null,error:null})
 expect(await initializeAdminUser({rpc} as any,input)).toBe(false)
 expect(rpc).toHaveBeenCalledTimes(2)
})
it('retries the same database operation after a lost response',async()=>{
 const rpc=vi.fn().mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce({data:true,error:null})
 expect(await initializeAdminUser({rpc} as any,input)).toBe(true)
 expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1])
})
it('never confirms a failed configuration',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:true,error:{message:'failure'}})
 expect(await initializeAdminUser({rpc} as any,input)).toBe(false)
})
it('includes the verified owner for member setup and stops retrying after success',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:true,error:null})
 expect(await initializeAdminUser({rpc} as any,{...input,ownerUserId:'owner'})).toBe(true)
 expect(rpc).toHaveBeenCalledTimes(1)
 expect(rpc.mock.calls[0][1].p_owner_user_id).toBe('owner')
})

it('retries durable registration with exactly the same ID after a lost response',async()=>{
 const rpc=vi.fn().mockRejectedValueOnce(new Error('Lost')).mockResolvedValueOnce({data:true,error:null})
 expect(await registerAdminSetup({rpc} as any,{requestId:'request',adminId:'admin',email:'new@example.invalid',mode:'invite'})).toBe(true)
 expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1])
})

it.each([{code:'weak_password',status:500},{code:'over_email_send_rate_limit',status:429},{code:'unexpected_failure',status:500},null])('keeps ambiguous provider failures pending: %j',async error=>{
 const rpc=vi.fn()
 expect(await resolveRejectedAdminSetup({rpc} as any,'request','admin',error)).toBe(false)
 expect(rpc).not.toHaveBeenCalled()
})
it('resolves a definitive validation rejection only after database confirmation',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:true,error:null})
 expect(await resolveRejectedAdminSetup({rpc} as any,'request','admin',{code:'weak_password',status:422})).toBe(true)
 expect(rpc).toHaveBeenCalledWith('reject_admin_setup_request',{p_request_id:'request',p_admin_id:'admin',p_code:'weak_password'})
})
