import {expect,it,vi} from 'vitest'
import type {SupabaseClient} from '@supabase/supabase-js'
import type {Database} from '@/lib/types/supabase'
vi.mock('@/lib/usage',()=>({emailSendCeiling:vi.fn(async()=>10),checkStorageQuota:vi.fn(async()=>({limitBytes:1000}))}))
vi.mock('@/lib/invoices/dispatch-mail',()=>({dispatchInvoiceMail:vi.fn()}))
vi.mock('@/lib/invoices/mailer',()=>({invoiceMailer:vi.fn(()=>({}))}))
import {dispatchInvoiceMail} from '@/lib/invoices/dispatch-mail'
import {deliverMailRequest} from '@/lib/invoices/deliver-request'
it.each(['success','lost-upload-response','wrong-bytes','download-failed','completion-failed','reconciliation-pending'])('archives original sent PDF: %s',async scenario=>{
 const bytes=Buffer.from('original sent PDF')
 vi.mocked(dispatchInvoiceMail).mockResolvedValue({status:'accepted',reconciliationPending:scenario==='reconciliation-pending',reminderNumber:null,dispatch:{id:'request',state:'accepted',provider_message_id:'mail',payload:{from:'a',to:['b'],subject:'s',text:'t',attachments:[{filename:'invoice.pdf',content:bytes.toString('base64'),contentType:'application/pdf'}]}}})
 const upload=vi.fn(async()=>({error:scenario==='lost-upload-response'?{message:'conflict'}:null}))
 const download=vi.fn(async()=>({error:scenario==='download-failed'?{message:'offline'}:null,data:new Blob([scenario==='wrong-bytes'?Buffer.from('wrong PDF'):bytes])}))
 const rpc=vi.fn(async()=>({error:scenario==='completion-failed'?{message:'offline'}:null,data:scenario!=='completion-failed'}))
 const db={from:()=>({select:()=>({in:async()=>({data:[{key:'resend_api_key',value:'test'}],error:null})})}),storage:{from:()=>({upload,download})},rpc} as unknown as SupabaseClient<Database>
 const result=await deliverMailRequest({db,id:'request',userId:'actor',invoiceId:'invoice',kind:'invoice',inputHash:'hash',payload:null})
 expect(dispatchInvoiceMail).toHaveBeenCalledWith(expect.objectContaining({emailLimit:10}))
 expect(result.status).toBe(200);expect(result.body.success).toBe(true)
 expect('archivePending' in result.body && result.body.archivePending).toBe(!['success','lost-upload-response'].includes(scenario))
 if(scenario==='reconciliation-pending'){expect(upload).not.toHaveBeenCalled();expect(rpc).not.toHaveBeenCalled();return}
 expect(upload).toHaveBeenCalledWith('invoices/invoice/dispatch-request.pdf',bytes,{contentType:'application/pdf',upsert:false})
 if(['wrong-bytes','download-failed'].includes(scenario))expect(rpc).not.toHaveBeenCalled()
 else expect(rpc).toHaveBeenCalledWith('complete_invoice_mail_archive',{p_id:'request',p_user_id:'actor'})
})
it('returns a definite unsent storage rejection without uploading an archive',async()=>{
 vi.mocked(dispatchInvoiceMail).mockResolvedValue({status:'storage_quota_exhausted'})
 const upload=vi.fn()
 const db={from:()=>({select:()=>({in:async()=>({data:[],error:null})})}),storage:{from:()=>({upload})}} as unknown as SupabaseClient<Database>
 const result=await deliverMailRequest({db,id:'request',userId:'actor',invoiceId:'invoice',kind:'invoice',inputHash:'hash',payload:null})
 expect(result.status).toBe(403)
 expect(result.body).toEqual(expect.objectContaining({success:false,notStarted:true,requestId:'request'}))
 expect(upload).not.toHaveBeenCalled()
 expect(dispatchInvoiceMail).toHaveBeenLastCalledWith(expect.objectContaining({storageLimit:1000}))
})
