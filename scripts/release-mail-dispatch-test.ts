import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
import {createClient} from '@supabase/supabase-js'
import {Resend} from 'resend'
import {dispatchInvoiceMail} from '../lib/invoices/dispatch-mail'
import type {Database} from '../lib/types/supabase'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const owner=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).owner
 const db=createClient<Database>(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${owner.id}' AND removed_at IS NULL`)
 const client=randomUUID(),invoice=randomUUID(),ids=[randomUUID(),randomUUID()],list=ids.map(v=>`'${v}'`).join(',')
 const now=new Date(),year=now.getUTCFullYear(),month=now.getUTCMonth()+1
 const before=sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${owner.id}' AND year=${year} AND month=${month}`)
 const keys=new Map<string,{body:string;id:string}>();let requests=0,delivered=0
 const server=createServer(async(req,res)=>{
  const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk))
  const body=Buffer.concat(chunks).toString(),data=JSON.parse(body),key=req.headers['idempotency-key']
  assert.equal(req.url,'/emails');assert.equal(typeof key,'string');assert.deepEqual(data.to,['test@amida.example']);requests++
  const existing=keys.get(key as string)
  if(existing){assert.equal(body,existing.body);res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:existing.id}));return}
  keys.set(key as string,{body,id:randomUUID()});delivered++
  // Provider accepted; its HTTP response was lost. Never forward to a real service.
  req.socket.destroy()
 })
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 const address=server.address();assert.ok(address && typeof address==='object')
 const mailer=new Resend('re_local_capture_only',{baseUrl:`http://127.0.0.1:${address.port}`})
 const payload={from:'test@amida.example',to:['test@amida.example'],subject:'Local test',text:'Original message',attachments:[{filename:'invoice.pdf',content:Buffer.from('original PDF bytes').toString('base64'),contentType:'application/pdf'}]}
 const options={db,mailer,id:ids[0],userId:owner.id,invoiceId:invoice,kind:'invoice' as const,inputHash:'a'.repeat(64),storageLimit:0,emailLimit:0,payload}
 const checks:string[]=[]
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','TEST mail dispatch','${owner.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}',998807,'2026-01-01','2026-01-31',100,0,0,100,'SEK','draft','${owner.id}','${company}')`)
  assert.equal((await dispatchInvoiceMail(options)).status,'unknown');assert.equal(delivered,1)
  assert.equal((await dispatchInvoiceMail(options)).status,'busy');assert.equal(requests,1)
  checks.push('Lost provider response remains unknown; concurrent retry does not invoke provider')
  sql(`UPDATE invoice_mail_dispatches SET lease_until=clock_timestamp()-interval '1 second' WHERE id='${ids[0]}'`)
  const result=await dispatchInvoiceMail({...options,payload:{...payload,text:'Regenerated text',attachments:[{...payload.attachments[0],content:'different'}]}})
  assert.equal(result.status,'accepted');assert.equal(delivered,1);assert.equal(requests,2)
  if(result.status==='accepted'){assert.equal(result.reconciliationPending,false);assert.deepEqual(result.dispatch.payload,{...payload,tags:[{name:"amida_dispatch",value:ids[0]}]})}
  checks.push('Retry uses byte-identical provider body and same SDK idempotency header; one delivery')
  assert.equal(sql(`SELECT status FROM invoices WHERE id='${invoice}'`),'sent')
  assert.equal(sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${owner.id}' AND year=${year} AND month=${month}`),String(Number(before||0)+1))
  const replay=await dispatchInvoiceMail({...options,payload:null});assert.equal(replay.status,'accepted');assert.equal(requests,2)
  assert.equal(sql(`SELECT count(*) FROM activity_events WHERE metadata->>'dispatch_id'='${ids[0]}'`),'1')
  checks.push('Accepted replay bypasses provider and does not increment usage/activity again')
  assert.equal((await dispatchInvoiceMail({...options,id:ids[1]})).status,'unknown');assert.equal(requests,3)
  sql(`UPDATE invoice_mail_dispatches SET first_attempt_at=clock_timestamp()-interval '24 hours',lease_until=clock_timestamp()-interval '1 second' WHERE id='${ids[1]}'`)
  assert.equal((await dispatchInvoiceMail({...options,id:ids[1],payload:null})).status,'needs_review');assert.equal(requests,3)
  checks.push('Expired unknown send cannot invoke provider again')
  fs.writeFileSync('../amida/review/implementation-mail-dispatch-20261205.json',JSON.stringify({date:new Date().toISOString(),checks,limits:['Real installed SDK and local DB; loopback fake provider emulates idempotency','Routes and client request-id persistence not wired yet','PDF archival and final external-operation closure remain','No external delivery']},null,2))
  console.log('PASS',checks.length,'SDK/database recovery scenarios')
 }finally{
  sql(`DELETE FROM activity_events WHERE entity_id='${invoice}'; DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE id IN (${list})); DELETE FROM invoice_mail_dispatches WHERE id IN (${list}); DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'; ${before===''?`DELETE FROM usage_tracking WHERE user_id='${owner.id}' AND year=${year} AND month=${month}`:`UPDATE usage_tracking SET email_send_count=${Number(before)} WHERE user_id='${owner.id}' AND year=${year} AND month=${month}`}`)
  await new Promise<void>(resolve=>server.close(()=>resolve()))
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
