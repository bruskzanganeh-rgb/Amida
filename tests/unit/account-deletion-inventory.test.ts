import {expect,it,vi} from 'vitest'
import {collectAccountDeletionFiles} from '@/lib/account-deletion-inventory'
it('keeps shared references and includes receipt and invoice files in the persisted-manifest input',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:{candidates:[{bucket:'expenses',value:'receipts/r.pdf'},{bucket:'expenses',value:'invoices/i/sent.pdf'},{bucket:'company-documents',value:'shared.pdf'}],retained:[{bucket:'company-documents',value:'shared.pdf'}]},error:null})
 expect(await collectAccountDeletionFiles({rpc} as any,'user','lease','https://test.invalid')).toEqual([{bucket:'expenses',path:'invoices/i/sent.pdf'},{bucket:'expenses',path:'receipts/r.pdf'}])
 expect(rpc).toHaveBeenCalledWith('account_deletion_file_references',{p_user_id:'user',p_token:'lease'})
})
it.each([null,{}, {candidates:[]}, {candidates:[],retained:[{bucket:'unknown',value:'file'}]}])('rejects incomplete inventories: %j',async data=>{
 const rpc=vi.fn().mockResolvedValue({data,error:null})
 await expect(collectAccountDeletionFiles({rpc} as any,'user','lease','https://test.invalid')).rejects.toThrow('incomplete')
})
it('does not interpret a read error as an empty inventory',async()=>{
 const rpc=vi.fn().mockResolvedValue({data:{candidates:[],retained:[]},error:{message:'unavailable'}})
 await expect(collectAccountDeletionFiles({rpc} as any,'user','lease','https://test.invalid')).rejects.toThrow('confirmed')
})
