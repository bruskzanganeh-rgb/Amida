// @vitest-environment node
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {expect,it} from 'vitest'
import {authFetch,getAdminClient,TEST_COMPANY_ID,TEST_OWNER_ID} from './helpers'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
it('recovers a two-day-old send through provider GET with one durable audit and no sending',async()=>{
 const db=getAdminClient(),client=randomUUID(),invoice=randomUUID(),id=randomUUID(),providerId=randomUUID()
 const payload={from:'test@amida.example',to:['recipient@amida.example'],subject:'Original invoice',text:'Original message',attachments:[{filename:'invoice.pdf',content:'JVBERg==',contentType:'application/pdf'}],tags:[{name:'amida_dispatch',value:id}]}
 let reads=0,sends=0,match=false,offline=false
 const server=createServer((req,res)=>{
  if(req.method!=='GET'){sends++;res.writeHead(500);res.end();return}
  reads++;if(offline){res.writeHead(503);res.end('{}');return}
  res.setHeader('content-type','application/json')
  if(req.url!==`/emails/${providerId}`){res.writeHead(404);res.end('{}');return}
  res.end(JSON.stringify({object:'email',id:providerId,...payload,subject:match?payload.subject:'Wrong invoice',created_at:new Date(Date.now()-2*86400000).toISOString(),last_event:'sent',bcc:[],cc:[],reply_to:[],html:null,scheduled_at:null}))
 })
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(58400,'127.0.0.1',resolve)})
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','Admin recovery','${TEST_OWNER_ID}','${TEST_COMPANY_ID}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}',998810,'2026-01-01','2026-01-31',100,0,0,100,'SEK','draft','${TEST_OWNER_ID}','${TEST_COMPANY_ID}')`)
  expect((await db.rpc('prepare_invoice_mail_dispatch',{p_id:id,p_user_id:TEST_OWNER_ID,p_invoice_id:invoice,p_kind:'invoice',p_input_hash:'a'.repeat(64),p_payload:payload})).error).toBeNull()
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:TEST_OWNER_ID,p_limit:0,p_storage_limit:0})).error).toBeNull()
  sql(`UPDATE invoice_mail_dispatches SET first_attempt_at=clock_timestamp()-interval '2 days',lease_until=clock_timestamp()-interval '1 day' WHERE id='${id}'`)
  const post=()=>authFetch('/api/admin/invoice-mail/reconcile',{method:'POST',body:JSON.stringify({requestId:id,providerId})})
  expect((await post()).status).toBe(409)
  expect(sql(`SELECT state FROM invoice_mail_dispatches WHERE id='${id}'`)).toBe('sending')
  expect(sql(`SELECT count(*) FROM audit_logs WHERE table_name='invoice_mail_dispatches' AND record_id='${id}'`)).toBe('0')
  match=true
  const accepted=await post();expect(accepted.status).toBe(200)
  expect(await accepted.json()).toMatchObject({success:true,providerAccepted:true,registrationPending:false,noEmailSent:true,archivePending:true})
  offline=true
  expect(await (await post()).json()).toMatchObject({success:true,registrationPending:false,archivePending:true,noEmailSent:true})
  const differentId=await authFetch('/api/admin/invoice-mail/reconcile',{method:'POST',body:JSON.stringify({requestId:id,providerId:randomUUID()})})
  expect(differentId.status).toBe(409)
  expect(sql(`SELECT count(*) FROM audit_logs WHERE table_name='invoice_mail_dispatches' AND record_id='${id}'`)).toBe('1')
  expect(sql(`SELECT status FROM invoices WHERE id='${invoice}'`)).toBe('sent')
  expect(reads).toBe(2);expect(sends).toBe(0)
 }finally{
  server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))
  sql(`DELETE FROM audit_logs WHERE table_name='invoice_mail_dispatches' AND record_id='${id}'; DELETE FROM activity_events WHERE entity_id='${invoice}'; DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE id='${id}'); DELETE FROM invoice_mail_dispatches WHERE id='${id}'; DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'`)
 }
},60000)
