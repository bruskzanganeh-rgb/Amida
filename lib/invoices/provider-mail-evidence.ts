import type {MailSnapshot} from './dispatch-mail'
import type {GetEmailResponseSuccess} from 'resend'

/** Only use evidence obtained directly through the authenticated provider SDK.
 * Matching subject/recipient alone is never sufficient to identify a send. */
export function verifyProviderMailEvidence(options:{
 requestId:string;providerId:string;payload:MailSnapshot;firstAttemptAt:string;
 evidence:GetEmailResponseSuccess;now?:number
}):void {
 const {requestId,providerId,payload,firstAttemptAt,evidence,now=Date.now()}=options
 const tag=(tags:MailSnapshot['tags'])=>tags?.filter(t=>t.name==='amida_dispatch')
 const saved=tag(payload.tags),received=tag(evidence.tags)
 if(saved?.length!==1 || saved[0].value!==requestId || received?.length!==1 || received[0].value!==requestId) throw new Error('Exact dispatch evidence unavailable')
 if(evidence.id!==providerId || evidence.object!=='email') throw new Error('Provider identity mismatch')
 const equal=(a:string[]|null|undefined,b:string[]|null|undefined)=>JSON.stringify([...(a||[])].sort())===JSON.stringify([...(b||[])].sort())
 if(evidence.from!==payload.from || evidence.subject!==payload.subject || evidence.text!==payload.text ||
  !equal(evidence.to,payload.to) || !equal(evidence.bcc,payload.bcc?[payload.bcc]:[]) ||
  !equal(evidence.reply_to,payload.replyTo?[payload.replyTo]:[]) || !equal(evidence.cc,[])) throw new Error('Provider content mismatch')
 const created=Date.parse(evidence.created_at),attempt=Date.parse(firstAttemptAt)
 if(!Number.isFinite(created) || !Number.isFinite(attempt) || created<attempt-300_000 || created>now+300_000) throw new Error('Provider time mismatch')
 // Acceptance is not inbox delivery. Failed/scheduled/queued mail is not proof of sending.
 if(!['sent','delivered','delivery_delayed','bounced','complained','opened','clicked'].includes(evidence.last_event)) throw new Error('Provider send not confirmed')
}
