import {expect,it} from 'vitest'
import type {GetEmailResponseSuccess} from 'resend'
import {verifyProviderMailEvidence} from '@/lib/invoices/provider-mail-evidence'
const now=Date.parse('2026-12-05T12:00:00Z')
const payload={from:'Amida <mail@example.invalid>',to:['to@example.invalid'],subject:'Invoice',text:'Saved original',attachments:[],tags:[{name:'amida_dispatch',value:'request-id'}]}
const evidence:GetEmailResponseSuccess={object:'email',id:'provider-id',message_id:'message',from:payload.from,to:payload.to,subject:payload.subject,text:payload.text,html:null,bcc:[],cc:[],reply_to:[],created_at:'2026-12-03T11:00:00Z',last_event:'delivered',scheduled_at:null,tags:payload.tags}
const verify=(changes:Partial<GetEmailResponseSuccess>={})=>verifyProviderMailEvidence({requestId:'request-id',providerId:'provider-id',payload,firstAttemptAt:'2026-12-03T11:00:00Z',evidence:{...evidence,...changes},now})
it.each(['sent','delivered','delivery_delayed','bounced','complained','opened','clicked'] as const)('accepts verified send evidence even beyond 24h: %s',last_event=>expect(()=>verify({last_event})).not.toThrow())
it.each(['failed','queued','scheduled','canceled','suppressed'] as const)('rejects unconfirmed sending: %s',last_event=>expect(()=>verify({last_event})).toThrow())
it.each([{tags:[]},{tags:[{name:'amida_dispatch',value:'other'}]},{tags:[...payload.tags,...payload.tags]},{id:'other'},{to:['other@example.invalid']},{subject:'Changed'},{text:'Changed'},{cc:['unexpected@example.invalid']},{bcc:['unexpected@example.invalid']},{reply_to:['unexpected@example.invalid']},{from:'other@example.invalid'},{created_at:'invalid'},{created_at:'2026-12-02T11:00:00Z'},{created_at:'2027-01-01T11:00:00Z'}])('rejects mismatching evidence %j',change=>expect(()=>verify(change)).toThrow())
it('refuses legacy records without the stored tag even when provider tag matches',()=>expect(()=>verifyProviderMailEvidence({requestId:'request-id',providerId:'provider-id',payload:{...payload,tags:undefined},firstAttemptAt:'2026-12-03T11:00:00Z',evidence,now})).toThrow())
