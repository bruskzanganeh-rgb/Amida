import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const owner=accounts.owner, other=accounts.free
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const caller=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
 assert.ifError((await caller.auth.signInWithPassword({email:owner.email,password:owner.password})).error)
 const cid=sql(`SELECT company_id FROM company_members WHERE user_id='${owner.id}' AND removed_at IS NULL`)
 const client=randomUUID(),invoice=randomUUID(),id=randomUUID(),expired=randomUUID(),prepared=randomUUID()
 const ids=[id,expired,prepared].map(v=>`'${v}'`).join(',')
 const checks:string[]=[]
 const prep=(request=id,payload:unknown={from:'test@amida.example',attachments:[{content:'YWJjZGVm',contentType:'application/pdf'}]})=>admin.rpc('prepare_invoice_mail_dispatch',{p_id:request,p_user_id:owner.id,p_invoice_id:invoice,p_kind:'invoice',p_input_hash:'a'.repeat(64),p_payload:payload})
 const claim=(request=id)=>admin.rpc('claim_invoice_mail_with_archive',{p_id:request,p_user_id:owner.id,p_storage_limit:0,p_limit:0})
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','TEST mail journal','${owner.id}','${cid}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}',998805,'2026-01-01','2026-01-31',100,0,0,100,'SEK','draft','${owner.id}','${cid}')`)
  const initial=await Promise.all(Array.from({length:12},()=>prep()))
  initial.forEach(r=>assert.ifError(r.error));assert.equal(new Set(initial.map(r=>r.data.operation_id)).size,1)
  checks.push('12 concurrent preparations preserve one dispatch and external operation')
  const replay=await prep(id,{attachments:[{content:'newly-regenerated-pdf'}]});assert.ifError(replay.error)
  assert.deepEqual(replay.data.payload,initial[0].data.payload)
  checks.push('Replay returns the original attachment bytes, ignoring regenerated payload')
  const mismatch=await admin.rpc('prepare_invoice_mail_dispatch',{p_id:id,p_user_id:owner.id,p_invoice_id:invoice,p_kind:'invoice',p_input_hash:'b'.repeat(64),p_payload:{}})
  assert.equal(mismatch.error?.code,'22023');checks.push('Changed input identity rejected')
  const claims=await Promise.all(Array.from({length:12},()=>claim()))
  claims.forEach(r=>assert.ifError(r.error));assert.equal(claims.filter(r=>r.data.outcome==='send').length,1);assert.equal(claims.filter(r=>r.data.outcome==='busy').length,11)
  checks.push('12 concurrent claims authorize one sender')
  sql(`UPDATE invoice_mail_dispatches SET lease_until=clock_timestamp()-interval '1 second' WHERE id='${id}'`)
  const retry=await claim();assert.ifError(retry.error);assert.equal(retry.data.outcome,'send');assert.deepEqual(retry.data.dispatch.payload,initial[0].data.payload)
  checks.push('Expired lease permits retry with original payload and identity')
  assert.ifError((await prep(expired)).error);assert.equal((await claim(expired)).data.outcome,'send')
  sql(`UPDATE invoice_mail_dispatches SET first_attempt_at=clock_timestamp()-interval '23 hours',lease_until=clock_timestamp()-interval '1 second' WHERE id='${expired}'`)
  assert.equal((await claim(expired)).data.outcome,'needs_review');checks.push('Unconfirmed attempt beyond 23h cannot be resent')
  const confirmation={p_id:id,p_user_id:owner.id,p_provider_message_id:'local-'+id}
  const accepted=await Promise.all(Array.from({length:12},()=>admin.rpc('accept_invoice_mail_dispatch',confirmation)))
  accepted.forEach(r=>{assert.ifError(r.error);assert.equal(r.data,true)})
  sql(`UPDATE invoice_mail_dispatches SET first_attempt_at=clock_timestamp()-interval '48 hours' WHERE id='${id}'`)
  assert.equal((await claim()).data.outcome,'accepted');checks.push('Concurrent confirmation is repeatable; accepted send never reopens after expiry')
  assert.equal((await admin.rpc('accept_invoice_mail_dispatch',{...confirmation,p_provider_message_id:'different'})).error?.code,'22023')
  assert.ifError((await prep(prepared)).error)
  assert.equal((await admin.rpc('accept_invoice_mail_dispatch',{...confirmation,p_id:prepared})).error?.code,'22023');checks.push('Conflicting confirmation and unattempted confirmation rejected')
  assert.equal((await admin.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:other.id,p_storage_limit:0,p_limit:0})).error?.code,'42501')
  assert.equal((await caller.rpc('claim_invoice_mail_with_archive',{p_id:id,p_user_id:owner.id,p_storage_limit:0,p_limit:0})).error?.code,'42501')
  assert.equal((await caller.from('invoice_mail_dispatches').select('*')).error?.code,'42501');checks.push('Other actor and browser access rejected')
  assert.equal(sql(`SELECT count(*) FROM account_external_operations o JOIN invoice_mail_dispatches d ON d.operation_id=o.id WHERE d.id IN (${ids}) AND o.state='active'`),'3')
  checks.push('Unreconciled sends retain account-deletion fence')
  fs.writeFileSync('../amida/review/implementation-mail-journal-20261205.json',JSON.stringify({date:new Date().toISOString(),checks,limitations:['Foundation only: routes/UI not wired yet','Provider idempotency key and payload serialization still need end-to-end integration','Usage/status/history reconciliation and journal retention/account deletion cleanup remain','No external emails or charges']},null,2))
  console.log('PASS',checks.length,'journal invariants')
 }finally{
  sql(`DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE id IN (${ids})); DELETE FROM invoice_mail_dispatches WHERE id IN (${ids}); DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM clients WHERE id='${client}'`)
  await caller.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
