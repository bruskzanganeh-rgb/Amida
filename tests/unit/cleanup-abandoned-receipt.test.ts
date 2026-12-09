import {expect,it,vi} from 'vitest'
import {cleanupAbandonedReceipt} from '@/lib/expenses/cleanup-abandoned-receipt'
it.each([null,true,undefined])('does not remove an unauthorized path %s',async data=>{
 const remove=vi.fn(),rpc=vi.fn().mockResolvedValue({data,error:null})
 expect(await cleanupAbandonedReceipt({rpc,storage:{from:()=>({remove})}} as never,'user','operation')).toBe(false)
 expect(remove).not.toHaveBeenCalled()
})
it('keeps the operation unresolved when physical removal fails',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:'receipts/test.png',error:null}),remove=vi.fn().mockResolvedValue({error:{message:'unavailable'}})
 expect(await cleanupAbandonedReceipt({rpc,storage:{from:()=>({remove})}} as never,'user','operation')).toBe(false)
 expect(rpc).toHaveBeenCalledTimes(1)
})
it('requires database confirmation after physical removal',async()=>{
 const rpc=vi.fn().mockResolvedValueOnce({data:'receipts/test.png',error:null}).mockResolvedValueOnce({data:false,error:null})
 const remove=vi.fn().mockResolvedValue({error:null})
 expect(await cleanupAbandonedReceipt({rpc,storage:{from:()=>({remove})}} as never,'user','operation')).toBe(false)
 expect(remove).toHaveBeenCalledWith(['receipts/test.png'])
})
