import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json'));
const a=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json'));
assert.equal(config.API_URL,'http://127.0.0.1:58321');
const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const sql=q=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const cid=sql(`SELECT company_id FROM company_members WHERE user_id='${a.owner.id}'`);
const email=`setup-${crypto.randomUUID()}@amida.example`,password=crypto.randomBytes(24).toString('base64url');
const created=await admin.auth.admin.createUser({email,password,email_confirm:true});if(created.error)throw created.error;
const uid=created.data.user.id;
try {
 sql(`INSERT INTO company_members(company_id,user_id,role) VALUES ('${cid}','${uid}','member')`);
 const jar=new Map();const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:cs=>cs.forEach(c=>jar.set(c.name,c.value))}});
 const {error}=await client.auth.signInWithPassword({email,password});if(error)throw error;
 const post=body=>fetch('http://127.0.0.1:3102/api/auth/setup-member',{method:'POST',headers:{'content-type':'application/json',cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:JSON.stringify(body)});
 for(const body of [{full_name:'Test Musician',phone:'111'},{full_name:'Updated Musician',phone:'222'}]) {
  const response=await post(body);const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.ok,true);
  const stored=JSON.parse(sql(`SELECT json_build_array((SELECT full_name FROM company_members WHERE user_id='${uid}'),(SELECT phone FROM company_settings WHERE user_id='${uid}'),(SELECT onboarding_completed FROM company_settings WHERE user_id='${uid}'),(SELECT count(*) FROM company_settings WHERE user_id='${uid}'))`));
  assert.deepEqual(stored,[body.full_name,body.phone,true,1]);
 }
 sql(`UPDATE company_members SET removed_at=now() WHERE user_id='${uid}'`);
 assert.equal((await post({full_name:'Denied'})).status,403);
 assert.equal(sql(`SELECT full_name FROM company_members WHERE user_id='${uid}'`),'Updated Musician');
 console.log('PASS: first setup creates settings, second updates one row, removed member denied without name change');
 fs.writeFileSync('../amida/review/implementation-member-setup-api-tests-20261204.json',JSON.stringify({local_only:true,first_insert_verified:true,subsequent_update_verified:true,no_duplicate_settings:true,removed_member_denied:true},null,2));
 await client.auth.signOut();
} finally {
 sql(`DELETE FROM company_settings WHERE user_id='${uid}'; DELETE FROM company_members WHERE user_id='${uid}';`);
 const deleted=await admin.auth.admin.deleteUser(uid);if(deleted.error)throw deleted.error;
}
