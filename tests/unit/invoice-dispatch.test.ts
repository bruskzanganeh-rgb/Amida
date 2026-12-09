import {expect,it,vi} from 'vitest'
import type {SupabaseClient} from '@supabase/supabase-js'
import type {Database} from '@/lib/types/supabase'
import type {Resend} from 'resend'
import {dispatchInvoiceMail} from '@/lib/invoices/dispatch-mail'
const payload={from:'test@amida.example',to:['test@amida.example'],subject:'Test',text:'Original',attachments:[{filename:'invoice.pdf',content:'JVBERg==',contentType:'application/pdf'}]}
it.each(['prepare-error','claim-error','busy','needs_review','quota_exhausted','storage_quota_exhausted','provider-throw','provider-error','accept-lost-response','accept-failed','reconcile-error','accepted-replay'])('handles %s without duplicate provider calls',async scenario=>{
 let accepts=0
 const rpc=vi.fn(async(name:string)=>{
  if(name==='prepare_invoice_mail_dispatch')return {data:{},error:scenario==='prepare-error'?{message:'offline'}:null}
  if(name==='claim_invoice_mail_with_archive')return {error:scenario==='claim-error'?{message:'offline'}:null,data:{outcome:['busy','needs_review','quota_exhausted','storage_quota_exhausted'].includes(scenario)?scenario:scenario==='accepted-replay'?'accepted':'send',dispatch:{id:'request-1',payload,provider_message_id:scenario==='accepted-replay'?'mail-1':null}}}
  if(name==='accept_invoice_mail_dispatch'){
   accepts++
   if(scenario==='accept-lost-response' && accepts===1)throw new Error('Committed but response lost')
   return {data:scenario!=='accept-failed',error:scenario==='accept-failed'?{message:'offline'}:null}
  }
  if(name==='reconcile_invoice_mail_dispatch')return {data:{success:true,reminderNumber:null},error:scenario==='reconcile-error'?{message:'offline'}:null}
  throw new Error(name)
 })
 const send=vi.fn(async()=>{
  if(scenario==='provider-throw')throw new Error('Lost provider response')
  return scenario==='provider-error'?{error:{message:'unconfirmed'},data:null}:{data:{id:'mail-1'},error:null}
 })
 const action=dispatchInvoiceMail({db:{rpc} as unknown as SupabaseClient<Database>,mailer:{emails:{send}} as unknown as Pick<Resend,'emails'>,id:'request-1',userId:'actor',invoiceId:'invoice',kind:'invoice',inputHash:'a'.repeat(64),emailLimit:10,storageLimit:1000,payload})
 if(['prepare-error','claim-error'].includes(scenario)){await expect(action).rejects.toThrow();expect(send).not.toHaveBeenCalled();return}
 const result=await action
 if(['busy','needs_review','quota_exhausted','storage_quota_exhausted'].includes(scenario)){expect(result.status).toBe(scenario);expect(send).not.toHaveBeenCalled();return}
 if(scenario==='accepted-replay')expect(send).not.toHaveBeenCalled()
 else {expect(send).toHaveBeenCalledTimes(1);expect(send).toHaveBeenCalledWith(payload,expect.objectContaining({idempotencyKey:'amida-mail/request-1',signal:expect.any(AbortSignal)}))}
 if(['provider-throw','provider-error','accept-failed'].includes(scenario))expect(result.status).toBe('unknown')
 else {expect(result.status).toBe('accepted');if(result.status==='accepted')expect(result.reconciliationPending).toBe(scenario==='reconcile-error')}
 if(['accept-lost-response','accept-failed'].includes(scenario))expect(accepts).toBe(2)
 if(['provider-throw','provider-error','accept-failed'].includes(scenario))expect(rpc.mock.calls.some(([name])=>name==='reconcile_invoice_mail_dispatch')).toBe(false)
})
