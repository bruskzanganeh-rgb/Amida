import {beforeEach,expect,it,vi} from 'vitest'
import {NextResponse} from 'next/server'
vi.mock('@/lib/admin',()=>({verifyAdmin:vi.fn()}))
vi.mock('@/lib/invoices/mailer',()=>({invoiceMailer:vi.fn()}))
import {verifyAdmin} from '@/lib/admin'
import {invoiceMailer} from '@/lib/invoices/mailer'
import {POST} from '@/app/api/admin/invoice-mail/reconcile/route'
const requestId='910615c8-5788-422a-a43f-8fd9007b6dc6',providerId='910615c8-5788-422a-a43f-8fd9007b6dc7'
const payload={from:'test@example.invalid',to:['recipient@example.invalid'],subject:'Invoice',text:'Original',attachments:[],tags:[{name:'amida_dispatch',value:requestId}]}
let scenario='ok'
const send=vi.fn(),get=vi.fn()
const rpc=vi.fn(async(name:string)=>{
 if(name==='admin_invoice_mail_dispatch')return scenario==='missing'?{data:null,error:{message:'missing'}}:{data:{id:requestId,user_id:'owner',state:scenario==='prepared'?'prepared':'sending',first_attempt_at:'2026-01-01T10:00:00Z',input_hash:'a'.repeat(64),payload:scenario==='legacy'?{...payload,tags:undefined}:payload},error:null}
 if(name==='admin_confirm_invoice_mail')return {data:scenario!=='write-failure',error:scenario==='write-failure'?{message:'offline'}:null}
 if(name==='reconcile_invoice_mail_dispatch')return {data:{success:scenario!=='registration-failure'},error:null}
 throw new Error(name)
})
beforeEach(()=>{
 scenario='ok';vi.clearAllMocks()
 vi.mocked(verifyAdmin).mockResolvedValue({userId:'admin',supabase:{rpc,from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{value:'local-key'},error:null})})})})}} as never)
 get.mockImplementation(async()=>({error:scenario==='provider-unavailable'?{message:'offline'}:null,data:{object:'email',id:providerId,from:payload.from,to:scenario==='wrong-recipient'?['wrong@example.invalid']:payload.to,subject:payload.subject,text:payload.text,created_at:'2026-01-01T10:00:00Z',tags:payload.tags,last_event:scenario==='queued'?'queued':'sent'}}))
 vi.mocked(invoiceMailer).mockReturnValue({emails:{get,send}} as never)
})
const post=(body:unknown={requestId,providerId})=>POST(new Request('http://localhost/api/admin/invoice-mail/reconcile',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}))
it.each([401,403])('rejects unauthorized access %s before provider lookup',async status=>{
 vi.mocked(verifyAdmin).mockResolvedValue(NextResponse.json({error:'Denied'},{status}))
 expect((await post()).status).toBe(status);expect(get).not.toHaveBeenCalled();expect(rpc).not.toHaveBeenCalled()
})
it('rejects untrusted evidence submitted by the caller',async()=>{expect((await post({requestId,providerId,evidence:{last_event:'sent'}})).status).toBe(400);expect(get).not.toHaveBeenCalled()})
it.each([['missing',404],['prepared',409],['legacy',409],['wrong-recipient',409],['queued',409],['provider-unavailable',503]] as const)('does not confirm %s',async(mode,status)=>{
 scenario=mode;expect((await post()).status).toBe(status)
 expect(rpc.mock.calls.some(([name])=>name==='admin_confirm_invoice_mail')).toBe(false);expect(send).not.toHaveBeenCalled()
})
it('confirms provider evidence with an audit fingerprint and never sends',async()=>{
 const response=await post();expect(response.status).toBe(200)
 expect(await response.json()).toMatchObject({success:true,providerAccepted:true,registrationPending:false,archivePending:true,noEmailSent:true})
 expect(get).toHaveBeenCalledWith(providerId)
 expect(rpc).toHaveBeenCalledWith('admin_confirm_invoice_mail',expect.objectContaining({p_actor:'admin',p_id:requestId,p_provider_id:providerId,p_evidence_hash:expect.stringMatching(/^[a-f0-9]{64}$/)}))
 expect(send).not.toHaveBeenCalled()
})
it('does not register after failed durable confirmation',async()=>{scenario='write-failure';expect((await post()).status).toBe(503);expect(rpc.mock.calls.some(([name])=>name==='reconcile_invoice_mail_dispatch')).toBe(false);expect(send).not.toHaveBeenCalled()})
it('reports accepted mail with pending registration without sending',async()=>{scenario='registration-failure';expect(await (await post()).json()).toMatchObject({success:true,registrationPending:true,noEmailSent:true});expect(send).not.toHaveBeenCalled()})
