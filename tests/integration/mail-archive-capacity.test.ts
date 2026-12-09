// @vitest-environment node
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {expect,it} from 'vitest'
import {getAdminClient,TEST_COMPANY_ID,TEST_OWNER_ID} from './helpers'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
it('admits only one of twelve PDF archives into the last six storage bytes',async()=>{
 const db=getAdminClient(),client=randomUUID(),invoice=randomUUID(),ids=Array.from({length:12},()=>randomUUID()),list=ids.map(id=>`'${id}'`).join(',')
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','Archive capacity','${TEST_OWNER_ID}','${TEST_COMPANY_ID}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}',998809,'2026-01-01','2026-01-31',100,0,0,100,'SEK','draft','${TEST_OWNER_ID}','${TEST_COMPANY_ID}')`)
  const usage=await db.rpc('storage_usage_bytes',{p_user_id:TEST_OWNER_ID});expect(usage.error).toBeNull()
  for(const id of ids)expect((await db.rpc('prepare_invoice_mail_dispatch',{p_id:id,p_user_id:TEST_OWNER_ID,p_invoice_id:invoice,p_kind:'invoice',p_input_hash:'a'.repeat(64),p_payload:{attachments:[{contentType:'application/pdf',content:'YWJjZGVm'}]}})).error).toBeNull()
  const claims=await Promise.all(ids.map(id=>db.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:TEST_OWNER_ID,p_limit:0,p_storage_limit:Number(usage.data)+6})))
  claims.forEach(r=>expect(r.error).toBeNull())
  expect(claims.filter(r=>r.data.outcome==='send')).toHaveLength(1)
  expect(claims.filter(r=>r.data.outcome==='storage_quota_exhausted')).toHaveLength(11)
  expect(sql(`SELECT sum(o.reserved_bytes) FROM account_external_operations o JOIN invoice_mail_dispatches d ON d.operation_id=o.id WHERE d.id IN (${list}) AND o.state<>'finished'`)).toBe('6')
 }finally{
  sql(`DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE id IN (${list})); DELETE FROM invoice_mail_dispatches WHERE id IN (${list}); DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'`)
 }
},30000)
