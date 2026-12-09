import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({sign:vi.fn()}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({storage:{from:()=>({createSignedUrl:m.sign})}})}))
import { getDocumentSignedUrl } from '@/lib/supabase/document-storage'
beforeEach(()=>{m.sign.mockReset()})
it('requests download disposition only for downloads and preserves the original filename',async()=>{
 m.sign.mockResolvedValue({data:{signedUrl:'https://example.test/signed'},error:null})
 await getDocumentSignedUrl('owner/document.pdf')
 expect(m.sign).toHaveBeenLastCalledWith('owner/document.pdf',3600,undefined)
 await getDocumentSignedUrl('owner/document.pdf','Concert agreement.pdf')
 expect(m.sign).toHaveBeenLastCalledWith('owner/document.pdf',3600,{download:'Concert agreement.pdf'})
})
it('does not return a usable URL when storage rejects access',async()=>{
 const log=vi.spyOn(console,'error').mockImplementation(()=>{})
 m.sign.mockResolvedValue({data:null,error:{message:'Access denied'}})
 expect(await getDocumentSignedUrl('other/document.pdf')).toBeNull()
 log.mockRestore()
})
