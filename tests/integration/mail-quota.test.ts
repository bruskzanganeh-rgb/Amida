// @vitest-environment node
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {expect,it} from 'vitest'
import {getAdminClient,TEST_COMPANY_ID,TEST_OWNER_ID} from './helpers'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
it('reserves the last email slot once across distinct simultaneous sends and transfers it into usage without double counting',async()=>{
 const db=getAdminClient(),client=randomUUID(),invoice=randomUUID(),ids=Array.from({length:26},()=>randomUUID()),list=ids.map(id=>`'${id}'`).join(',')
 const year=new Date().getUTCFullYear(),month=new Date().getUTCMonth()+1
 const before=sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${TEST_OWNER_ID}' AND year=${year} AND month=${month}`)
 const ceiling=Number(before||0)+1
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','Local quota test','${TEST_OWNER_ID}','${TEST_COMPANY_ID}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}',998808,'2026-01-01','2026-01-31',100,0,0,100,'SEK','draft','${TEST_OWNER_ID}','${TEST_COMPANY_ID}')`)
  for(const id of ids){
   const result=await db.rpc('prepare_invoice_mail_dispatch',{p_id:id,p_user_id:TEST_OWNER_ID,p_invoice_id:invoice,p_kind:'invoice',p_input_hash:'a'.repeat(64),p_payload:{to:['test@amida.example'],subject:'Quota test',text:'Local only',attachments:[{contentType:"application/pdf",content:"YWJjZGVm"}]}})
   expect(result.error).toBeNull()
  }
  const claims=await Promise.all(ids.slice(0,12).map(id=>db.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:ceiling})))
  claims.forEach(result=>expect(result.error).toBeNull())
  expect(claims.filter(result=>result.data.outcome==='send')).toHaveLength(1)
  expect(claims.filter(result=>result.data.outcome==='quota_exhausted')).toHaveLength(11)
  const winner=ids[claims.findIndex(result=>result.data.outcome==='send')],loser=ids[claims.findIndex(result=>result.data.outcome==='quota_exhausted')]
  expect(sql(`SELECT count(*) FROM invoice_mail_dispatches d JOIN account_external_operations o ON o.id=d.operation_id WHERE d.id IN (${list}) AND d.state='cancelled' AND d.payload='{}'::jsonb AND o.state='finished'`)).toBe('11')
  expect((await db.rpc('accept_invoice_mail_dispatch',{p_id:loser,p_user_id:TEST_OWNER_ID,p_provider_message_id:'must-not-accept'})).error?.code).toBe('22023')
  sql(`UPDATE invoice_mail_dispatches SET lease_until=clock_timestamp()-interval '1 second' WHERE id='${winner}'`)
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:winner,p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:ceiling})).data.outcome).toBe('send')
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:loser,p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:0})).data.outcome).toBe('quota_exhausted')
  expect((await db.rpc('accept_invoice_mail_dispatch',{p_id:winner,p_user_id:TEST_OWNER_ID,p_provider_message_id:'local-'+winner})).error).toBeNull()
  const [reconciled,...racingClaims]=await Promise.all([
   db.rpc('reconcile_invoice_mail_dispatch',{p_id:winner,p_user_id:TEST_OWNER_ID}),
   ...ids.slice(14).map(id=>db.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:ceiling})),
  ])
  expect(reconciled.error).toBeNull()
  racingClaims.forEach(result=>{expect(result.error).toBeNull();expect(result.data.outcome).toBe('quota_exhausted')})
  expect(sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${TEST_OWNER_ID}' AND year=${year} AND month=${month}`)).toBe(String(ceiling))
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:ids[12],p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:ceiling})).data.outcome).toBe('quota_exhausted')
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:ids[13],p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:ceiling+1})).data.outcome).toBe('send')
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:winner,p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:ceiling})).data.outcome).toBe('accepted')
  expect((await db.rpc('claim_invoice_mail_with_archive',{p_id:winner,p_user_id:TEST_OWNER_ID,p_storage_limit:0,p_limit:-1})).error?.code).toBe('22023')
 }finally{
  sql(`DELETE FROM activity_events WHERE entity_id='${invoice}'; DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE id IN (${list})); DELETE FROM invoice_mail_dispatches WHERE id IN (${list}); DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'; ${before===''?`DELETE FROM usage_tracking WHERE user_id='${TEST_OWNER_ID}' AND year=${year} AND month=${month}`:`UPDATE usage_tracking SET email_send_count=${Number(before)} WHERE user_id='${TEST_OWNER_ID}' AND year=${year} AND month=${month}`}`)
 }
},30000)
