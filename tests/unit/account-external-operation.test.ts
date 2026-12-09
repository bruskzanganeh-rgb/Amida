import {expect,it,vi} from 'vitest'
import {runAccountExternalOperation} from '@/lib/account-external-operation'
it('does not call an external service without a confirmed start',async()=>{
 const action=vi.fn(),rpc=vi.fn().mockResolvedValue({data:null,error:{message:'deleting'}})
 await expect(runAccountExternalOperation({rpc} as any,'user','storage',action)).rejects.toThrow('authorized');expect(action).not.toHaveBeenCalled()
})
it('records a reconciled outcome after the operation',async()=>{
 const rpc=vi.fn().mockResolvedValueOnce({data:'operation',error:null}).mockResolvedValueOnce({data:true,error:null})
 expect(await runAccountExternalOperation({rpc} as any,'user','storage',async()=>({value:42,confirmed:true}))).toBe(42)
 expect(rpc.mock.calls[1][1]).toEqual({p_user_id:'user',p_operation_id:'operation',p_confirmed:true})
})
it('keeps transport failures unresolved rather than releasing in finally',async()=>{
 const rpc=vi.fn().mockResolvedValueOnce({data:'operation',error:null}).mockResolvedValueOnce({data:true,error:null})
 await expect(runAccountExternalOperation({rpc} as any,'user','mail',async()=>{throw new Error('lost response')})).rejects.toThrow('lost response')
 expect(rpc.mock.calls[1][1].p_confirmed).toBe(false)
})
it('does not report success when the completion record fails',async()=>{
 const rpc=vi.fn().mockResolvedValueOnce({data:'operation',error:null}).mockResolvedValueOnce({data:false,error:null})
 await expect(runAccountExternalOperation({rpc} as any,'user','billing',async()=>({value:'done',confirmed:true}))).rejects.toThrow('recorded')
})
