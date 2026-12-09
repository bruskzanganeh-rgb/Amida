import {expect,it,vi} from 'vitest'
import {retryReceiptCleanup} from '@/lib/expenses/retry-receipt-cleanup'
it('retries only server-supplied references and records successful cleanup',async()=>{
 const rpc=vi.fn(async(name:string)=>({data:name==='pending_receipt_retirements'?['receipts/old.pdf']:true,error:null}))
 const remove=vi.fn().mockResolvedValue({error:null})
 const result=await retryReceiptCleanup({rpc,storage:{from:()=>({remove})}} as any,'user','https://test.example','receipts/current.pdf')
 expect(result).toEqual({checked:1,pending:false})
 expect(rpc.mock.calls[0]).toEqual(['pending_receipt_retirements',{p_user_id:'user',p_exclude_url:'receipts/current.pdf'}])
 expect(remove).toHaveBeenCalledWith(['receipts/old.pdf'])
 expect(rpc.mock.calls.at(-1)?.[0]).toBe('finish_receipt_file_retirement')
})
it.each([null,{},['a',null],Array(6).fill('a')])('does not trust an invalid work list %j',async data=>{
 const remove=vi.fn();const result=await retryReceiptCleanup({rpc:vi.fn().mockResolvedValue({data,error:null}),storage:{from:()=>({remove})}} as any,'user','https://test.example')
 expect(result.pending).toBe(true);expect(remove).not.toHaveBeenCalled()
})
it('keeps an unavailable queue pending without throwing into the successful save',async()=>{
 expect(await retryReceiptCleanup({rpc:vi.fn().mockRejectedValue(new Error('offline'))} as any,'user','https://test.example')).toEqual({checked:0,pending:true})
})
