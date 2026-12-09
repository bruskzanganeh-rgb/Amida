import {expect,it,vi} from 'vitest'
import {cleanupAbandonedDocument} from '@/lib/documents/cleanup-abandoned-document'
it.each([null,true,undefined])('does not remove an unauthorized path %s',async data=>{
 const remove=vi.fn(),rpc=vi.fn().mockResolvedValue({data,error:null})
 expect(await cleanupAbandonedDocument({rpc,storage:{from:()=>({remove})}} as never,'user','operation')).toBe(false)
 expect(remove).not.toHaveBeenCalled()
})
it('keeps the operation unresolved when physical removal fails',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:'user/test.pdf',error:null}),remove=vi.fn().mockResolvedValue({error:{message:'unavailable'}})
 expect(await cleanupAbandonedDocument({rpc,storage:{from:()=>({remove})}} as never,'user','operation')).toBe(false)
 expect(rpc).toHaveBeenCalledTimes(1)
})
it('requires database confirmation after physical removal',async()=>{
 const rpc=vi.fn().mockResolvedValueOnce({data:'user/test.pdf',error:null}).mockResolvedValueOnce({data:false,error:null})
 const remove=vi.fn().mockResolvedValue({error:null})
 expect(await cleanupAbandonedDocument({rpc,storage:{from:()=>({remove})}} as never,'user','operation')).toBe(false)
 expect(remove).toHaveBeenCalledWith(['user/test.pdf'])
})
