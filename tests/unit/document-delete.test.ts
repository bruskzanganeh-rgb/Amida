import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({read:vi.fn(),remove:vi.fn(),deleted:vi.fn(),deleteStart:vi.fn()}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({
 storage:{from:()=>({remove:m.remove})},
 from:()=>({select:()=>({eq:()=>({single:m.read})}),delete:()=>{m.deleteStart();const chain={eq:()=>chain,select:()=>({single:m.deleted})};return chain}})
})}))
import { deleteCompanyDocument } from '@/lib/supabase/document-storage'
beforeEach(()=>{vi.clearAllMocks();m.read.mockResolvedValue({data:{file_path:'current.pdf'},error:null});m.remove.mockResolvedValue({error:null});m.deleted.mockResolvedValue({data:{id:'one'},error:null})})
it('does not remove metadata when storage fails',async()=>{
 m.remove.mockResolvedValue({error:{message:'unavailable'}})
 await expect(deleteCompanyDocument('one')).rejects.toMatchObject({stage:'file'})
 expect(m.deleteStart).not.toHaveBeenCalled()
})
it('does not touch storage when the record is inaccessible',async()=>{
 m.read.mockResolvedValue({data:null,error:{message:'denied'}})
 await expect(deleteCompanyDocument('one')).rejects.toThrow()
 expect(m.remove).not.toHaveBeenCalled()
})
it('reports partial failure then completes on retry with an already absent file',async()=>{
 m.deleted.mockResolvedValueOnce({data:null,error:{message:'temporary failure'}})
 await expect(deleteCompanyDocument('one')).rejects.toMatchObject({stage:'record'})
 await expect(deleteCompanyDocument('one')).resolves.toBeUndefined()
 expect(m.remove).toHaveBeenLastCalledWith(['current.pdf'])
 expect(m.deleted).toHaveBeenCalledTimes(2)
})
it('does not report a no-op database deletion as success',async()=>{
 m.deleted.mockResolvedValue({data:null,error:null})
 await expect(deleteCompanyDocument('one')).rejects.toMatchObject({stage:'record'})
})
