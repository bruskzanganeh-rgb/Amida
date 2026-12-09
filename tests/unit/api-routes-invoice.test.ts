import {beforeEach,describe,expect,it,vi} from 'vitest'
vi.mock('@/lib/supabase/server',()=>({createClient:vi.fn()}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:vi.fn()}))
vi.mock('@/lib/rate-limit',()=>({rateLimit:vi.fn(()=>({success:true})),rateLimitResponse:()=>new Response('{}',{status:429})}))
vi.mock('@/lib/usage',()=>({checkUsageLimit:vi.fn()}))
vi.mock('@/lib/effective-subscription',()=>({getEffectiveSubscription:vi.fn(async()=>({plan:'pro'}))}))
vi.mock('@/lib/pdf/generator',()=>({generateInvoicePdf:vi.fn(async()=>Buffer.from('original PDF bytes'))}))
vi.mock('@/lib/invoices/deliver-request',async importOriginal=>({...await importOriginal<object>(),findMailRequest:vi.fn(),deliverMailRequest:vi.fn()}))
import {createClient} from '@/lib/supabase/server'
import {createAdminClient} from '@/lib/supabase/admin'
import {rateLimit} from '@/lib/rate-limit'
import {checkUsageLimit} from '@/lib/usage'
import {generateInvoicePdf} from '@/lib/pdf/generator'
import {findMailRequest,deliverMailRequest,mailInputHash} from '@/lib/invoices/deliver-request'
const id='910615c8-5788-422a-a43f-8fd9007b6dc6'
function chain(data:unknown,error:unknown=null){
 const result={data,error};const q:Record<string,unknown>={then:(resolve:(v:unknown)=>void)=>resolve(result)}
 for(const name of ['select','eq','in','order','limit'])q[name]=()=>q
 q.single=q.maybeSingle=async()=>result
 return q
}
for(const endpoint of ['send-email','send-reminder'])describe(endpoint,()=>{
 let invoiceError=false,linesError=false,historyError=false
 const from=vi.fn((table:string)=>{
  if(table==='invoices')return chain({id:'invoice',invoice_number:42,status:'draft',total:1250,currency:'SEK',client:{name:'Client',invoice_language:'en'}},invoiceError?{message:'missing'}:null)
  if(table==='company_members')return chain({company_id:'company'})
  if(table==='companies')return chain({company_name:'Test AB'})
  if(table==='invoice_lines')return chain([{description:'Service',amount:1000,vat_rate:25}],linesError?{message:'offline'}:null)
  if(table==='invoice_reminders')return chain(null,historyError?{message:'offline'}:null)
  if(table==='platform_config')return chain({value:'Amida'})
  if(table==='invoice_gigs')return chain([])
  throw new Error(table)
 })
 const auth={getUser:vi.fn()}
 beforeEach(()=>{
  vi.clearAllMocks();invoiceError=linesError=historyError=false
  auth.getUser.mockResolvedValue({data:{user:{id:'actor',email:'actor@amida.example'}}})
  vi.mocked(createClient).mockResolvedValue({auth,from} as never)
  vi.mocked(createAdminClient).mockReturnValue({from:()=>chain([{key:'resend_api_key',value:'test-key'}])} as never)
  vi.mocked(rateLimit).mockReturnValue({success:true} as never)
  vi.mocked(checkUsageLimit).mockResolvedValue({allowed:true,current:0,limit:10})
  vi.mocked(findMailRequest).mockResolvedValue(null)
  vi.mocked(deliverMailRequest).mockResolvedValue({status:200,body:{success:true,archivePending:false}} as never)
 })
 async function post(extra:object={}){
  const {POST}=endpoint==='send-email'?await import('@/app/api/invoices/send-email/route'):await import('@/app/api/invoices/send-reminder/route')
  return POST(new Request('http://localhost/api/invoices/'+endpoint,{method:'POST',body:JSON.stringify({invoiceId:'invoice',requestId:id,to:'test@amida.example',subject:'Test',message:'Original',...extra})}) as never)
 }
 it('rejects unauthenticated callers',async()=>{auth.getUser.mockResolvedValue({data:{user:null}});expect((await post()).status).toBe(401);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('rate limits before delivery',async()=>{vi.mocked(rateLimit).mockReturnValue({success:false} as never);expect((await post()).status).toBe(429);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('rejects missing recipient',async()=>{expect((await post({to:''})).status).toBe(400);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('rejects invalid stable identity',async()=>{expect((await post({requestId:'bad'})).status).toBe(400);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it.each([undefined,null,''])('rejects legacy identity %s without creating a send',async requestId=>{
  const response=await post({requestId});expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({notStarted:true,code:'CLIENT_UPDATE_REQUIRED'})
  expect(findMailRequest).not.toHaveBeenCalled();expect(deliverMailRequest).not.toHaveBeenCalled();expect(generateInvoicePdf).not.toHaveBeenCalled()
 })
 it('checks caller invoice access',async()=>{invoiceError=true;expect((await post()).status).toBe(404);expect(findMailRequest).not.toHaveBeenCalled()})
 it('blocks new sends over quota',async()=>{vi.mocked(checkUsageLimit).mockResolvedValue({allowed:false,current:10,limit:10});expect((await post()).status).toBe(403);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('fails closed when previous request cannot be read',async()=>{vi.mocked(findMailRequest).mockRejectedValue(new Error('offline'));expect((await post()).status).toBe(500);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('does not send partial invoice when lines cannot be loaded',async()=>{linesError=true;expect((await post()).status).toBe(503);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('recovers original payload without rebuilding PDF or checking quota again',async()=>{
  vi.mocked(findMailRequest).mockResolvedValue({inputHash:mailInputHash('test@amida.example','Test','Original')})
  expect((await post()).status).toBe(200)
  expect(generateInvoicePdf).not.toHaveBeenCalled();expect(checkUsageLimit).not.toHaveBeenCalled()
  expect(deliverMailRequest).toHaveBeenCalledWith(expect.objectContaining({id,payload:null,userId:'actor'}))
 })
 it('rejects changed contents under the same identity',async()=>{
  vi.mocked(findMailRequest).mockResolvedValue({inputHash:'different'})
  expect((await post()).status).toBe(409);expect(deliverMailRequest).not.toHaveBeenCalled()
 })
 it('explicit resume uses stored contents',async()=>{
  vi.mocked(findMailRequest).mockResolvedValue({inputHash:'saved-hash'})
  expect((await post({resume:true})).status).toBe(200)
  expect(deliverMailRequest).toHaveBeenCalledWith(expect.objectContaining({inputHash:'saved-hash',payload:null}))
 })
 it('missing resume never creates a new send',async()=>{expect((await post({resume:true})).status).toBe(404);expect(deliverMailRequest).not.toHaveBeenCalled()})
 it('stores exact PDF bytes in snapshot',async()=>{
  expect((await post()).status).toBe(200)
  const data=vi.mocked(deliverMailRequest).mock.calls[0][0]
  expect(data.id).toBe(id);expect(data.payload?.text).toBe('Original')
  expect(Buffer.from(data.payload!.attachments[0].content,'base64').toString()).toBe('original PDF bytes')
 })
 it('preserves uncertainty response instead of false success',async()=>{
  vi.mocked(deliverMailRequest).mockResolvedValue({status:502,body:{success:false,deliveryUnknown:true}} as never)
  const response=await post();expect(response.status).toBe(502);expect((await response.json()).deliveryUnknown).toBe(true)
 })
 if(endpoint==='send-email')it('rejects unauthorized external attachment',async()=>{expect((await post({attachmentUrls:['https://outside.example/file']})).status).toBe(500);expect(deliverMailRequest).not.toHaveBeenCalled()})
 else it('does not send when reminder history cannot be read',async()=>{historyError=true;expect((await post()).status).toBe(503);expect(deliverMailRequest).not.toHaveBeenCalled()})
})
