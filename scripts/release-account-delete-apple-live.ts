import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const email=`delete-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!',company=randomUUID()
 const created=await admin.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(created.error);const user=created.data.user!.id
 sql(`INSERT INTO subscriptions(user_id,plan,status,payment_provider,apple_transaction_id,current_period_end) VALUES('${user}','pro','active','apple','203${Date.now()}',now()+interval '1 month');`)
 const path=`${user}/deletion-test.pdf`
 sql(`INSERT INTO companies(id,company_name) VALUES('${company}','Deletion disposable'); INSERT INTO company_members(company_id,user_id,role) VALUES('${company}','${user}','owner'); INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed) VALUES('${user}','Deletion','','','${email}','','','SEK',true); INSERT INTO expenses(user_id,company_id,date,supplier,amount,attachment_url) VALUES('${user}','${company}','2026-12-05','Deletion test',10,'${path}');`)
 assert.ifError((await admin.storage.from('expenses').upload(path,Buffer.from('local test file'),{contentType:'application/pdf'})).error)
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(({name,value})=>jar.set(name,value))}})
 assert.ifError((await client.auth.signInWithPassword({email,password})).error)
 const receiptResponse=await fetch('http://127.0.0.1:3102/api/account/deletion-receipt',{method:'POST',headers:{Cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
 assert.equal(receiptResponse.status,200);const receipt=await receiptResponse.json()
 const checkReceipt=()=>fetch('http://127.0.0.1:3102/api/account/deletion-receipt',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:receipt.token})})
 assert.deepEqual(await (await checkReceipt()).json(),{completed:false})
 const request=(confirmed=true)=>fetch('http://127.0.0.1:3102/api/account',{method:'DELETE',headers:{Cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; '),'X-Amida-Account':user,...(confirmed?{'X-Amida-Apple-Billing':'continues-until-cancelled'}:{})}})
 const denied=await request(false);assert.equal(denied.status,409)
 assert.equal(sql(`SELECT count(*) FROM account_deletion_progress WHERE user_id='${user}'`),'0')
 assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`),'1')
 if(process.argv.includes('--interrupt')){
  const trigger='release_delete_'+user.replaceAll('-','')
  sql(`CREATE FUNCTION public.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id='${company}'::uuid THEN RAISE EXCEPTION 'Controlled deletion interruption' USING ERRCODE='P0004'; END IF; RETURN OLD; END $$; CREATE TRIGGER ${trigger} BEFORE DELETE ON companies FOR EACH ROW EXECUTE FUNCTION public.${trigger}();`)
  try{
   const failed=await request();assert.equal(failed.status,500)
   assert.equal(sql(`SELECT step FROM account_deletion_progress WHERE user_id='${user}'`),'3')
   assert.equal(sql(`SELECT billing->>'appleBillingAcknowledged' FROM account_deletion_progress WHERE user_id='${user}'`),'true')
   assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name='${path}'`),'0')
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE user_id='${user}'`),'1')
   assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`),'1')
   const busy=await request();assert.equal(busy.status,409);assert.equal((await busy.json()).code,'deletion_in_progress')
  }finally{sql(`DROP TRIGGER ${trigger} ON companies; DROP FUNCTION public.${trigger}();`)}
  // Advance only this disposable fixture's lease rather than wait five minutes.
  sql(`UPDATE account_deletion_progress SET lease_until=now()-interval '1 second' WHERE user_id='${user}';`)
 }
 if(process.argv.includes('--lost-confirmation')){
  const trigger='release_confirm_'+user.replaceAll('-','')
  sql(`CREATE FUNCTION public.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.user_id='${user}'::uuid AND NEW.step=4 THEN RAISE EXCEPTION 'Controlled final confirmation interruption' USING ERRCODE='P0004'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE UPDATE ON account_deletion_progress FOR EACH ROW EXECUTE FUNCTION public.${trigger}();`)
  try{
   const failed=await request();assert.equal(failed.status,500)
   assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`),'0')
   assert.equal(sql(`SELECT step FROM account_deletion_progress WHERE user_id='${user}'`),'3')
   assert.equal(sql(`SELECT billing->>'appleBillingAcknowledged' FROM account_deletion_progress WHERE user_id='${user}'`),'true')
   assert.equal(sql(`SELECT purged_at IS NOT NULL FROM account_deletion_progress WHERE user_id='${user}'`),'t')
  }finally{sql(`DROP TRIGGER ${trigger} ON account_deletion_progress; DROP FUNCTION public.${trigger}();`)}
  assert.deepEqual(await (await checkReceipt()).json(),{completed:true})
 }
 if(!process.argv.includes('--lost-confirmation')){
  const response=await request();const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.ok,true)
 }
 assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`),'0')
 assert.equal(sql(`SELECT count(*) FROM expenses WHERE user_id='${user}'`),'0')
 assert.equal(sql(`SELECT count(*) FROM companies WHERE id='${company}'`),'0')
 assert.equal(sql(`SELECT step FROM account_deletion_progress WHERE user_id='${user}'`),'4')
 assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name='${path}'`),'0')
 assert.deepEqual(await (await checkReceipt()).json(),{completed:true})
 const unknown=await fetch('http://127.0.0.1:3102/api/account/deletion-receipt',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'0'.repeat(64)})});assert.equal(unknown.status,404)
 assert.equal(sql(`SELECT billing IS NULL FROM account_deletion_progress WHERE user_id='${user}'`),'t')
 sql(`DELETE FROM account_deletion_receipts WHERE user_id='${user}'; DELETE FROM account_deletion_progress WHERE user_id='${user}'`)
 console.log(process.argv.includes('--lost-confirmation')?'PASS lost confirmation: auth gone, receipt finalizes only purged account without login':process.argv.includes('--interrupt')?'PASS interrupted Apple DELETE: rollback, busy lease and HTTP retry completed':'PASS actual Apple DELETE: persisted manifest, stored file, company data, authentication, completed progress')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
