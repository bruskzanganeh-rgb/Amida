import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')),owner=accounts.owner
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const caller=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
 assert.ifError((await caller.auth.signInWithPassword({email:owner.email,password:owner.password})).error)
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${owner.id}' AND removed_at IS NULL`)
 const client=randomUUID(),invoice=randomUUID(),ids=[randomUUID(),randomUUID()],list=ids.map(v=>`'${v}'`).join(',')
 const before=sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${owner.id}' AND year=2001 AND month=1`)
 const checks:string[]=[]
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','TEST mail reconcile','${owner.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}',998806,'2026-01-01','2026-01-31',100,0,0,100,'SEK','draft','${owner.id}','${company}')`)
  for(const [index,kind] of ['invoice','reminder'].entries()){
   const id=ids[index]
   const prepared=await admin.rpc('prepare_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id,p_invoice_id:invoice,p_kind:kind,p_input_hash:'a'.repeat(64),p_payload:{to:['test@amida.example'],subject:'Local test',text:'Original message',attachments:[{content:'YWJjZGVm',contentType:'application/pdf'}]}});assert.ifError(prepared.error)
   assert.equal((await admin.rpc('reconcile_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id})).error?.code,'22023')
   assert.ifError((await admin.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:owner.id,p_storage_limit:0,p_limit:0})).error)
   assert.ifError((await admin.rpc('accept_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id,p_provider_message_id:'local-'+id})).error)
   sql(`UPDATE invoice_mail_dispatches SET first_attempt_at='2001-01-31T23:59:59Z' WHERE id='${id}'`)
   if(kind==='invoice'){
    sql(`CREATE FUNCTION public.release_mail_reconcile_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${invoice}' THEN RAISE EXCEPTION 'Injected journal failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER release_mail_reconcile_fail BEFORE INSERT ON public.activity_events FOR EACH ROW EXECUTE FUNCTION public.release_mail_reconcile_fail()`)
    try{
     assert.equal((await admin.rpc('reconcile_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id})).error?.code,'P0001')
     assert.equal(sql(`SELECT status FROM invoices WHERE id='${invoice}'`),'draft')
     assert.equal(sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${owner.id}' AND year=2001 AND month=1`),before)
     assert.equal(sql(`SELECT reconciled_at IS NULL FROM invoice_mail_dispatches WHERE id='${id}'`),'t')
     checks.push('Injected final write failure rolls back invoice status, usage and reconciliation together')
    }finally{sql('DROP TRIGGER release_mail_reconcile_fail ON public.activity_events; DROP FUNCTION public.release_mail_reconcile_fail()')}
   }
   const all=await Promise.all(Array.from({length:12},()=>admin.rpc('reconcile_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id})))
   all.forEach(r=>{assert.ifError(r.error);assert.deepEqual(r.data,all[0].data)})
   assert.equal(sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${owner.id}' AND year=2001 AND month=1`),String(Number(before||0)+index+1))
   assert.equal(sql(`SELECT count(*) FROM activity_events WHERE metadata->>'dispatch_id'='${id}'`),'1')
   checks.push(`${kind}: 12 simultaneous confirmations create one usage increment and one activity event`)
   if(kind==='invoice'){
    assert.equal(sql(`SELECT status FROM invoices WHERE id='${invoice}'`),'sent')
    assert.equal(sql(`SELECT sent_date::date FROM invoices WHERE id='${invoice}'`),'2001-01-31')
    sql(`UPDATE invoices SET status='paid' WHERE id='${invoice}'`)
    assert.ifError((await admin.rpc('reconcile_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id})).error)
    assert.equal(sql(`SELECT status FROM invoices WHERE id='${invoice}'`),'paid')
    checks.push('Replaying confirmation preserves later paid status')
   }else{
    assert.equal(all[0].data.reminderNumber,1)
    assert.equal(sql(`SELECT count(*) FROM invoice_reminders WHERE invoice_id='${invoice}'`),'1')
    checks.push('Reminder history inserted once with stable number')
   }
   assert.equal((await caller.rpc('reconcile_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id})).error?.code,'42501')
   assert.equal((await admin.rpc('reconcile_invoice_mail_dispatch',{p_id:id,p_user_id:accounts.free.id})).error?.code,'42501')
  }
  checks.push('Recovery usage stays in original UTC attempt month; caller and wrong actor rejected')
  fs.writeFileSync('../amida/review/implementation-mail-reconciliation-20261205.json',JSON.stringify({date:new Date().toISOString(),checks,limits:['Database integration only; routes not connected yet','External-operation fence remains until PDF archival confirmed','No real provider call']},null,2))
  console.log('PASS',checks.length,'reconciliation invariants')
 }finally{
  sql(`DELETE FROM activity_events WHERE entity_id='${invoice}'; DELETE FROM invoice_reminders WHERE invoice_id='${invoice}'; DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE id IN (${list})); DELETE FROM invoice_mail_dispatches WHERE id IN (${list}); DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'; ${before===''?`DELETE FROM usage_tracking WHERE user_id='${owner.id}' AND year=2001 AND month=1`:`UPDATE usage_tracking SET email_send_count=${Number(before)} WHERE user_id='${owner.id}' AND year=2001 AND month=1`}`)
  await caller.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
