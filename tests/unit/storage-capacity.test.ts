import {afterEach,expect,it,vi} from 'vitest'
import {checkUploadCapacity} from '@/lib/storage-capacity'
const client=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/supabase/client',()=>({createClient:client}))
import {uploadGigAttachment} from '@/lib/supabase/storage'
import {uploadCompanyDocument} from '@/lib/supabase/document-storage'
afterEach(()=>{vi.unstubAllGlobals();vi.clearAllMocks()})
it.each([null,{}, {allowed:'true'}])('rejects unconfirmed capacity %s',async data=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>data}))
 await expect(checkUploadCapacity(100)).rejects.toThrow('Could not check storage capacity')
})
it.each(['network','http','json'])('stops uploads on %s failure',async failure=>{
 vi.stubGlobal('fetch',vi.fn(async()=>{
  if(failure==='network')throw new Error('offline')
  return {ok:failure!=='http',json:async()=>{throw new Error('invalid response')}}
 }))
 await expect(checkUploadCapacity(100)).rejects.toThrow('Could not check storage capacity')
})
it('preserves the upgrade error when capacity is insufficient',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({allowed:false})}))
 await expect(checkUploadCapacity(100)).rejects.toThrow('STORAGE_QUOTA_EXCEEDED')
})
it('checks the incoming size without caching and permits confirmed capacity',async()=>{
 const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({allowed:true,unlimited:true,limitBytes:null})})
 vi.stubGlobal('fetch',fetchMock)
 await expect(checkUploadCapacity(1024)).resolves.toBeUndefined()
 expect(fetchMock).toHaveBeenCalledWith('/api/storage/quota?incomingBytes=1024',{cache:'no-store'})
})

it.each(['document','gig'])('does not start %s upload when capacity cannot be checked',async kind=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false}))
 const file=new File(['test'],'test.pdf',{type:'application/pdf'})
 await expect(kind==='document'?uploadCompanyDocument(file):uploadGigAttachment('gig',file)).rejects.toThrow('Could not check storage capacity')
 expect(client).not.toHaveBeenCalled()
})
