import {NextResponse} from 'next/server'
import {createHash} from 'node:crypto'
import {z} from 'zod'
import {verifyAdmin} from '@/lib/admin'
import {invoiceMailer} from '@/lib/invoices/mailer'
import {verifyProviderMailEvidence} from '@/lib/invoices/provider-mail-evidence'
import type {MailSnapshot} from '@/lib/invoices/dispatch-mail'

const input=z.object({requestId:z.string().uuid(),providerId:z.string().uuid()}).strict()
/** Recovery only: deliberately no call to emails.send or deliverMailRequest. */
export async function POST(request:Request){
 const auth=await verifyAdmin()
 if(auth instanceof NextResponse)return auth
 const parsed=input.safeParse(await request.json().catch(()=>null))
 if(!parsed.success)return NextResponse.json({error:'Valid request and provider IDs required'},{status:400})
 const {supabase:db,userId:actor}=auth,{requestId,providerId}=parsed.data
 try{
  const found=await db.rpc('admin_invoice_mail_dispatch',{p_actor:actor,p_id:requestId})
  if(found.error || !found.data || typeof found.data!=='object' || Array.isArray(found.data))return NextResponse.json({error:'Dispatch unavailable'},{status:404})
  const job=found.data
  if(typeof job.first_attempt_at!=='string' || typeof job.user_id!=='string' || typeof job.input_hash!=='string' || !['sending','accepted'].includes(String(job.state)))return NextResponse.json({error:'No attempted send to reconcile'},{status:409})
  // A retry can arrive after both confirmation and registration committed.
  // Return the recorded outcome even if the provider is temporarily offline.
  if (job.state === 'accepted' && job.reconciled_at && job.reconciliation_result &&
      typeof job.reconciliation_result === 'object' && !Array.isArray(job.reconciliation_result) &&
      job.reconciliation_result.success === true) {
    if (job.provider_message_id !== providerId) {
      return NextResponse.json({error:'Provider ID differs from the recorded send.'},{status:409})
    }
    return NextResponse.json({success:true,providerAccepted:true,registrationPending:false,archivePending:!job.archived_at,noEmailSent:true,requestId})
  }
  const config=await db.from('platform_config').select('key,value').eq('key','resend_api_key').maybeSingle()
  if(config.error)throw new Error('Configuration unavailable')
  const provider=await invoiceMailer(config.data?.value).emails.get(providerId)
  if(provider.error || !provider.data)return NextResponse.json({error:'Provider evidence unavailable. Nothing was changed.'},{status:503})
  try{verifyProviderMailEvidence({requestId,providerId,payload:job.payload as unknown as MailSnapshot,firstAttemptAt:job.first_attempt_at,evidence:provider.data})}
  catch{return NextResponse.json({error:'Provider evidence does not confirm this exact send. Nothing was changed.'},{status:409})}
  const confirmed=await db.rpc('admin_confirm_invoice_mail',{p_actor:actor,p_id:requestId,p_provider_id:providerId,p_input_hash:job.input_hash,p_evidence_hash:createHash('sha256').update(JSON.stringify(provider.data)).digest('hex')})
  if(confirmed.error || confirmed.data!==true)return NextResponse.json({error:'Confirmation could not be recorded. Retry reconciliation; do not resend.'},{status:503})
  const reconciled=await db.rpc('reconcile_invoice_mail_dispatch',{p_id:requestId,p_user_id:job.user_id})
  const registered=!reconciled.error && !!reconciled.data && typeof reconciled.data==='object' && !Array.isArray(reconciled.data) && reconciled.data.success===true
  return NextResponse.json({success:true,providerAccepted:true,registrationPending:!registered,archivePending:!job.archived_at,noEmailSent:true,requestId})
 }catch{return NextResponse.json({error:'Reconciliation unavailable. No new email was sent.'},{status:503})}
}
