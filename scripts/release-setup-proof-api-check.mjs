import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json'));
assert.equal(config.API_URL,'http://127.0.0.1:58321');
const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const token=crypto.randomBytes(32).toString('hex');
const email=`proof-${crypto.randomUUID()}@amida.example`;
const created=await admin.auth.admin.createUser({email,password:crypto.randomBytes(24).toString('hex'),email_confirm:false,user_metadata:{setup_token:token}});
if(created.error)throw created.error;
const uid=created.data.user.id;
const code=('PROOF-'+crypto.randomUUID()).toUpperCase();
const sql=q=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const post=proof=>fetch('http://127.0.0.1:3102/api/auth/setup',{method:'POST',headers:{'content-type':'application/json','x-forwarded-for':`release-proof-${uid}`},body:JSON.stringify({user_id:uid,setup_token:proof,invitation_code:code})});
try {
 assert.equal((await post(undefined)).status,403);
 assert.equal((await post('b'.repeat(64))).status,403);
 assert.equal(sql(`SELECT count(*) FROM company_settings WHERE user_id='${uid}'`),'0');
 sql(`INSERT INTO invitation_codes(code,max_uses) VALUES('${code}',1)`);
 const responses=await Promise.all([post(token),post(token)]);
 for(const response of responses){assert.equal(response.status,200);assert.equal((await response.json()).ok,true);}
 assert.equal(sql(`SELECT count(*) FROM company_settings WHERE user_id='${uid}'`),'1');
 assert.equal(sql(`SELECT count(*) FROM subscriptions WHERE user_id='${uid}' AND plan='free'`),'1');
 assert.equal(sql(`SELECT use_count FROM invitation_codes WHERE code='${code}'`),'1');
 assert.equal(sql(`SELECT count(*) FROM registration_completions WHERE user_id='${uid}'`),'1');
 console.log('PASS: missing/wrong proof rejected; concurrent account setup produces one settings/subscription/completion and one code use');
 fs.writeFileSync('../amida/review/implementation-registration-api-tests-20261204.json',JSON.stringify({local_only:true,no_session:true,email_unconfirmed:true,missing_proof_403:true,wrong_proof_403:true,rejected_requests_created_no_settings:true,concurrent_setup_200:true,single_settings:true,single_free_subscription:true,single_code_use:true,single_completion:true,remaining:['Actual signup UI and email confirmation','Legacy orphan claiming decision pending']},null,2));
} finally {
 for (const table of ['clients','gigs','gig_dates','gig_types','gig_attachments','positions','invoices','invoice_lines','invoice_gigs','expenses','exchange_rates','contacts','ai_usage_logs']) sql(`UPDATE ${table} SET user_id=NULL WHERE user_id='${uid}'`);
 sql(`DELETE FROM company_settings WHERE user_id='${uid}'; DELETE FROM invitation_codes WHERE code='${code}'`);const deleted=await admin.auth.admin.deleteUser(uid);if(deleted.error)throw deleted.error;}
