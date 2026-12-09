// @vitest-environment node
import {beforeEach,describe,it,expect,vi} from 'vitest'
import {NextRequest} from 'next/server'
const m=vi.hoisted(()=>({references:vi.fn(),upload:vi.fn(),remove:vi.fn(),save:vi.fn(),filters:vi.fn(),readBack:vi.fn()}))
const oldUrl='https://test.example/storage/v1/object/public/expenses/receipts/old.png'
function client(){return {rpc:(name:string,args:unknown)=>['begin_account_external_operation','reserve_operation_storage','confirm_external_receipt_upload','record_account_external_file','finish_account_external_operation'].includes(name)?Promise.resolve({data:name==='begin_account_external_operation'?'operation':true,error:null}):m.references(name,args),auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:()=>{
 let updating=false
 const q={select(){return q},eq(...args:unknown[]){if(updating)m.filters(...args);return q},is(...args:unknown[]){if(updating)m.filters(...args);return q},update(){updating=true;return q},maybeSingle:()=>m.readBack(),single:()=>updating?m.save():Promise.resolve({data:{user_id:'user',company_id:'company',attachment_url:oldUrl,date:'2026-12-01'},error:null})};return q
},storage:{from:()=>({upload:m.upload,remove:m.remove,getPublicUrl:()=>({data:{publicUrl:'https://test.example/new.png'}}),createSignedUrl:async()=>({data:{signedUrl:'https://test.example/signed'}})})}}}
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>client()}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>client()}))
vi.mock('@/lib/usage',()=>({checkStorageQuota:async()=>({allowed:true,limitBytes:50000000})}))
vi.mock('@/lib/api-auth',()=>({validateApiKey:async()=>({success:true,userId:'user',scopes:['write:expenses']}),requireScope:()=>({success:true})}))
vi.mock('@/lib/rate-limit',()=>({rateLimit:()=>({success:true}),rateLimitResponse:vi.fn()}))
import {POST as web, DELETE as deleteWeb} from '@/app/api/expenses/[id]/attachment/route'
import {POST as api, DELETE as deleteApi} from '@/app/api/v1/expenses/[id]/receipt/route'
beforeEach(()=>{vi.clearAllMocks();m.readBack.mockResolvedValue({data:null,error:null});vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://test.example');m.references.mockResolvedValue({data:true,error:null});m.upload.mockResolvedValue({error:null});m.remove.mockResolvedValue({error:null});m.save.mockResolvedValue({data:{id:'expense'},error:null})})
for(const [name,handler] of [['app',web],['API',api]] as const){
 describe(name+' receipt replacement',()=>{
  const post=()=>{const f=new FormData();f.set('file',new Blob(['receipt'],{type:'image/png'}),'receipt.png');return handler(new NextRequest('http://localhost/receipt',{method:'POST',body:f}),{params:Promise.resolve({id:'expense'})})}
  it('conditions replacement on the receipt that was originally read',async()=>{
   expect((await post()).status).toBe(200)
   expect(m.filters).toHaveBeenCalledWith('attachment_url',oldUrl)
  })
  it('recovers a committed replacement after the write response is lost',async()=>{
   m.save.mockRejectedValue(new Error('connection lost'))
   m.readBack.mockResolvedValue({data:{attachment_url:'https://test.example/new.png',file_size:7},error:null})
   expect((await post()).status).toBe(200)
   expect(m.upload).toHaveBeenCalledTimes(1)
   expect(m.remove).toHaveBeenCalledWith(['receipts/old.png'])
  })
  it('does not confirm a different replacement',async()=>{
   m.save.mockRejectedValue(new Error('connection lost'))
   m.readBack.mockResolvedValue({data:{attachment_url:oldUrl,file_size:7},error:null})
   const response=await post()
   expect(response.status).toBe(503)
   expect((await response.json()).saveUncertain).toBe(true)
   expect(m.remove).not.toHaveBeenCalled()
  })
  it('keeps the original when upload fails',async()=>{m.upload.mockResolvedValue({error:{message:'unavailable'}});expect((await post()).status).toBe(502);expect(m.remove).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled()})
  it('keeps the original when database save fails',async()=>{m.save.mockResolvedValue({data:null,error:{message:'rejected'}});expect((await post()).status).toBe(503);expect(m.remove).not.toHaveBeenCalled()})
  it('requires an updated row, not just absence of an error',async()=>{m.save.mockResolvedValue({data:null,error:null});expect((await post()).status).toBe(503);expect(m.remove).not.toHaveBeenCalled()})
  it('keeps the original on an ambiguous save timeout',async()=>{m.save.mockRejectedValue(new Error('timeout'));expect((await post()).status).toBe(503);expect(m.remove).not.toHaveBeenCalled()})
  it('preserves a file referenced elsewhere',async()=>{m.references.mockResolvedValue({data:false,error:null});expect((await post()).status).toBe(200);expect(m.remove).not.toHaveBeenCalled()})
  it('reports pending cleanup without misreporting a saved replacement',async()=>{m.remove.mockRejectedValue(new Error('storage offline'));const response=await post();expect(response.status).toBe(200);const body=await response.json();expect((body.data||body).cleanupPending).toBe(true)})
  it('does not delete if reference lookup fails',async()=>{m.references.mockResolvedValue({data:null,error:{message:'unavailable'}});expect((await post()).status).toBe(200);expect(m.remove).not.toHaveBeenCalled()})
  it('keeps cleanup pending if removal cannot be recorded',async()=>{m.references.mockImplementation(async (name:string)=>name==='finish_receipt_file_retirement'?{data:null,error:{message:'unavailable'}}:{data:true,error:null});const response=await post();expect(response.status).toBe(200);const body=await response.json();expect((body.data||body).cleanupPending).toBe(true)})
  it('retires the original only after confirmed replacement',async()=>{expect((await post()).status).toBe(200);expect(m.remove).toHaveBeenCalledWith(['receipts/old.png']);expect(m.save.mock.invocationCallOrder[0]).toBeLessThan(m.remove.mock.invocationCallOrder[0])})
 })
}

for(const [name,handler] of [['app',deleteWeb],['API',deleteApi]] as const){
 describe(name+' receipt detach',()=>{
  const remove=()=>handler(new NextRequest('http://localhost/receipt',{method:'DELETE'}),{params:Promise.resolve({id:'expense'})})
  it('does not remove storage on failed detach',async()=>{m.save.mockResolvedValue({data:null,error:{message:'rejected'}});expect((await remove()).status).toBe(500);expect(m.remove).not.toHaveBeenCalled()})
  it('requires a confirmed detached row',async()=>{m.save.mockResolvedValue({data:null,error:null});expect((await remove()).status).toBe(500);expect(m.remove).not.toHaveBeenCalled()})
  it('retains shared files after detaching',async()=>{m.references.mockResolvedValue({data:false,error:null});expect((await remove()).status).toBe(200);expect(m.remove).not.toHaveBeenCalled()})
  it('removes only after confirmed detach',async()=>{expect((await remove()).status).toBe(200);expect(m.save.mock.invocationCallOrder[0]).toBeLessThan(m.remove.mock.invocationCallOrder[0])})
 })
}
