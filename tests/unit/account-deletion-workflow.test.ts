import {expect,it,vi} from 'vitest'
import {runAccountDeletion,type AccountDeletionOperations} from '@/lib/account-deletion-workflow'
function fixture(step=0){
 const calls:string[]=[]
 const fn=(name:string)=>vi.fn(async()=>{calls.push(name)})
 const ops:AccountDeletionOperations={
  claim:vi.fn(async()=>({completed:false,busy:false,step,lease_token:'verified-token'})),
  freezeAndPersistManifest:fn('freeze'),settleAndVerifyBilling:fn('billing'),
  readManifest:vi.fn(async()=>[{bucket:'expenses' as const,path:'account/receipt.pdf'}]),
  removeFiles:fn('files'),purgeData:fn('data'),deleteAuthAndVerify:fn('auth'),
  advance:vi.fn(async(_token,current)=>({step:current+1,completed:current===3})),
 }
 return {ops,calls}
}
it('removes authentication only after frozen manifest, billing, files and transactional data cleanup',async()=>{
 const {ops,calls}=fixture();expect(await runAccountDeletion(ops)).toBe('completed')
 expect(calls).toEqual(['freeze','billing','files','data','auth'])
 expect(ops.removeFiles).toHaveBeenCalledWith('verified-token',[{bucket:'expenses',path:'account/receipt.pdf'}])
})
it.each(['freezeAndPersistManifest','settleAndVerifyBilling','removeFiles','purgeData'] as const)('stops without deleting auth when %s fails',async operation=>{
 const {ops}=fixture();vi.mocked(ops[operation]).mockRejectedValue(new Error('Unconfirmed'))
 await expect(runAccountDeletion(ops)).rejects.toThrow('Unconfirmed')
 expect(ops.deleteAuthAndVerify).not.toHaveBeenCalled()
})
it('does not repeat billing or file removal when resuming the last phase',async()=>{
 const {ops,calls}=fixture(3);expect(await runAccountDeletion(ops)).toBe('completed')
 expect(calls).toEqual(['data','auth']);expect(ops.advance).toHaveBeenCalledWith('verified-token',3)
})
it('does not mark complete when auth deletion fails',async()=>{
 const {ops}=fixture(3);vi.mocked(ops.deleteAuthAndVerify).mockRejectedValue(new Error('Provider unavailable'))
 await expect(runAccountDeletion(ops)).rejects.toThrow();expect(ops.advance).not.toHaveBeenCalled()
})
it('does not continue if a progress response is lost or inconsistent',async()=>{
 const {ops}=fixture();vi.mocked(ops.advance).mockResolvedValue({step:3,completed:false})
 await expect(runAccountDeletion(ops)).rejects.toThrow('progress')
 expect(ops.settleAndVerifyBilling).not.toHaveBeenCalled()
})
it('does no destructive work while another worker holds the lease',async()=>{
 const {ops,calls}=fixture();vi.mocked(ops.claim).mockResolvedValue({busy:true,step:2})
 expect(await runAccountDeletion(ops)).toBe('busy');expect(calls).toEqual([])
})
it('recognizes a previously confirmed completion without repeating any deletion',async()=>{
 const {ops,calls}=fixture();vi.mocked(ops.claim).mockResolvedValue({completed:true,step:4})
 expect(await runAccountDeletion(ops)).toBe('completed');expect(calls).toEqual([])
})
