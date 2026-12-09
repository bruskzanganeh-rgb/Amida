import { expect, it } from 'vitest'
import { buildDeletionFileManifest, deletionFile } from '@/lib/account-deletion-files'
const base='https://test.supabase.co'
it.each(['public','sign','authenticated'])('resolves %s storage URL without preserving signed query tokens', mode=>{
 expect(deletionFile({bucket:'expenses',value:`${base}/storage/v1/object/${mode}/expenses/receipts/a%20b.pdf?token=secret`},base)).toEqual({bucket:'expenses',path:'receipts/a b.pdf'})
})
it('accepts stored invoice paths and null references',()=>{
 expect(deletionFile({bucket:'expenses',value:'invoices/id/sent.pdf'},base)?.path).toBe('invoices/id/sent.pdf')
 expect(deletionFile({bucket:'expenses',value:null},base)).toBeNull()
})
it.each(['https://other.invalid/storage/v1/object/public/expenses/a.pdf',`${base}/storage/v1/object/public/company-documents/a.pdf`,'../other.pdf','a/../other.pdf','/absolute.pdf','a\\b.pdf','a//b.pdf','a.pdf?token=x','data:text/plain,test',`${base}/storage/v1/object/public/expenses/a/../b.pdf`,`${base}/storage/v1/object/public/expenses/a/%2e%2e/b.pdf`])('rejects ambiguous or external reference %s',value=>{
 expect(()=>deletionFile({bucket:'expenses',value},base)).toThrow()
})
it('deduplicates equivalent references and preserves files still referenced by retained rows',()=>{
 const candidates=[{bucket:'expenses' as const,value:'receipts/a.pdf'},{bucket:'expenses' as const,value:`${base}/storage/v1/object/public/expenses/receipts/a.pdf`},{bucket:'company-documents' as const,value:'user/keep.pdf'}]
 const retained=[{bucket:'company-documents' as const,value:'user/keep.pdf'}]
 expect(buildDeletionFileManifest(candidates,retained,base)).toEqual([{bucket:'expenses',path:'receipts/a.pdf'}])
})
it('does not silently ignore unresolved retained references',()=>{
 expect(()=>buildDeletionFileManifest([{bucket:'expenses',value:'a.pdf'}],[{bucket:'expenses',value:'https://unknown.invalid/a.pdf'}],base)).toThrow()
})
