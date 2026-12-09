import Stripe from 'stripe'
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
 const stripeConfig=JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json','utf8'));assert.ok(stripeConfig.STRIPE_SECRET_KEY.startsWith('sk_test_'))
 const stripe=new Stripe(stripeConfig.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
 const customer=await stripe.customers.create({name:'Amida disposable full deletion TEST',metadata:{user_id:user,purpose:'account-deletion-chain'}})
 assert.equal(customer.livemode,false)
 let subscription:Stripe.Subscription|undefined
 try{
 subscription=await stripe.subscriptions.create({customer:customer.id,items:[{price:stripeConfig.STRIPE_PRO_MONTHLY_PRICE_ID}],trial_period_days:7})
 assert.equal(subscription.livemode,false)
 const path=`${user}/deletion-test.pdf`
 sql(`INSERT INTO companies(id,company_name) VALUES('${company}','Deletion disposable'); INSERT INTO company_members(company_id,user_id,role) VALUES('${company}','${user}','owner'); INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed) VALUES('${user}','Deletion','','','${email}','','','SEK',true); INSERT INTO expenses(user_id,company_id,date,supplier,amount,attachment_url) VALUES('${user}','${company}','2026-12-05','Deletion test',10,'${path}');`)
 sql(`INSERT INTO subscriptions(user_id,company_id,plan,status,stripe_customer_id,stripe_subscription_id,payment_provider) VALUES('${user}','${company}','pro','trialing','${customer.id}','${subscription.id}','stripe');`)
 assert.ifError((await admin.storage.from('expenses').upload(path,Buffer.from('local test file'),{contentType:'application/pdf'})).error)
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(({name,value})=>jar.set(name,value))}})
 assert.ifError((await client.auth.signInWithPassword({email,password})).error)
 const receiptResponse=await fetch('http://127.0.0.1:3102/api/account/deletion-receipt',{method:'POST',headers:{Cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
 assert.equal(receiptResponse.status,200);const receipt=await receiptResponse.json()
 const checkReceipt=()=>fetch('http://127.0.0.1:3102/api/account/deletion-receipt',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:receipt.token})})
 assert.deepEqual(await (await checkReceipt()).json(),{completed:false})
 const request=()=>fetch('http://127.0.0.1:3102/api/account',{method:'DELETE',headers:{Cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
 if(process.argv.includes('--outstanding')){
  const item=await stripe.invoiceItems.create({customer:customer.id,amount:100,currency:'sek',description:'LOCAL RELEASE TEST pending obligation'})
  try{
   const blocked=await request();assert.equal(blocked.status,409);assert.equal((await blocked.json()).code,'billing_verification_required')
   assert.equal(sql(`SELECT count(*) FROM account_deletion_progress WHERE user_id='${user}'`),'0')
   assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`),'1')
   assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name='${path}'`),'1')
   assert.equal((await stripe.subscriptions.retrieve(subscription.id)).status,'trialing')
  }finally{await stripe.invoiceItems.del(item.id)}
 }
 if(process.argv.includes('--interrupt')){
  const trigger='release_delete_'+user.replaceAll('-','')
  sql(`CREATE FUNCTION public.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id='${company}'::uuid THEN RAISE EXCEPTION 'Controlled deletion interruption' USING ERRCODE='P0004'; END IF; RETURN OLD; END $$; CREATE TRIGGER ${trigger} BEFORE DELETE ON companies FOR EACH ROW EXECUTE FUNCTION public.${trigger}();`)
  try{
   const failed=await request();assert.equal(failed.status,500)
   assert.equal(sql(`SELECT step FROM account_deletion_progress WHERE user_id='${user}'`),'3')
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
   assert.equal(sql(`SELECT purged_at IS NOT NULL FROM account_deletion_progress WHERE user_id='${user}'`),'t')
  }finally{sql(`DROP TRIGGER ${trigger} ON account_deletion_progress; DROP FUNCTION public.${trigger}();`)}
  assert.deepEqual(await (await checkReceipt()).json(),{completed:true})
 }
 if(!process.argv.includes('--lost-confirmation')){
  const response=await request();const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.ok,true)
 }
 assert.equal((await stripe.subscriptions.retrieve(subscription.id)).status,'canceled')
 assert.equal((await stripe.paymentIntents.list({customer:customer.id})).data.length,0)
 assert.equal(sql(`SELECT billing IS NULL FROM account_deletion_progress WHERE user_id='${user}'`),'t')
 assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`),'0')
 assert.equal(sql(`SELECT count(*) FROM expenses WHERE user_id='${user}'`),'0')
 assert.equal(sql(`SELECT count(*) FROM companies WHERE id='${company}'`),'0')
 assert.equal(sql(`SELECT step FROM account_deletion_progress WHERE user_id='${user}'`),'4')
 assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name='${path}'`),'0')
 assert.deepEqual(await (await checkReceipt()).json(),{completed:true})
 const unknown=await fetch('http://127.0.0.1:3102/api/account/deletion-receipt',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:'0'.repeat(64)})});assert.equal(unknown.status,404)
 sql(`DELETE FROM account_deletion_receipts WHERE user_id='${user}'; DELETE FROM account_deletion_progress WHERE user_id='${user}'`)
 console.log(process.argv.includes('--lost-confirmation')?'PASS lost confirmation: auth gone, receipt finalizes only purged account without login':process.argv.includes('--interrupt')?'PASS interrupted DELETE: rollback, busy lease and HTTP retry completed':'PASS actual DELETE: persisted manifest, stored file, company data, authentication, completed progress')
 }finally{if(subscription&&(await stripe.subscriptions.retrieve(subscription.id)).status!=='canceled')await stripe.subscriptions.cancel(subscription.id,{invoice_now:false,prorate:false});await stripe.customers.del(customer.id)}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
