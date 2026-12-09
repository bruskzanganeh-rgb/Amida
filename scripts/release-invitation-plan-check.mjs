import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServerClient} from '@supabase/ssr';
const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json'));
const a=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json'));
assert.equal(config.API_URL,'http://127.0.0.1:58321');
const sql=q=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const owner=a.owner.id,member=a.member.id;
const previous=sql(`SELECT status FROM subscriptions WHERE user_id='${owner}'`);
assert.equal(previous,'active');
assert.equal(sql(`SELECT count(*) FROM subscriptions WHERE user_id='${member}'`),'0');
const jar=new Map();
const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}});
const {error}=await client.auth.signInWithPassword(a.owner);if(error)throw error;
const before=sql('SELECT count(*) FROM company_invitations');
try {
 sql(`UPDATE subscriptions SET status='canceled' WHERE user_id='${owner}'; INSERT INTO subscriptions(user_id,company_id,plan,status) SELECT '${member}',company_id,'team','active' FROM subscriptions WHERE user_id='${owner}';`);
 const response=await fetch('http://127.0.0.1:3102/api/invitations/create',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; '),'content-type':'application/json'},body:'{}'});
 assert.equal(response.status,403);
 assert.equal(sql('SELECT count(*) FROM company_invitations'),before);
 console.log('PASS: canceled owner cannot invite using stale active member subscription; no invitation created');
 fs.writeFileSync('../amida/review/implementation-invitation-owner-plan-20261204.json',JSON.stringify({local_only:true,api_403:true,stale_member_plan_does_not_grant_invitation:true,no_invitation_created:true,unit_tests:3,remaining:['Effective plan resolution for UI/quotas across company members']},null,2));
} finally {
 sql(`DELETE FROM subscriptions WHERE user_id='${member}'; UPDATE subscriptions SET status='active' WHERE user_id='${owner}';`);
 await client.auth.signOut();
}
