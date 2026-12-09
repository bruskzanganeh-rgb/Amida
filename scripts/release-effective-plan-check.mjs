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
const {error}=await client.auth.signInWithPassword(a.member);if(error)throw error;
const check=async expected=>{
 const response=await fetch('http://127.0.0.1:3102/api/subscription',{headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}});
 assert.equal(response.status,200);const data=await response.json();assert.equal(data.plan,expected);
 assert(data.subscription===null || data.subscription.user_id===member,'Never exposes owner billing details');
};
try {
 await check('team');
 sql(`UPDATE subscriptions SET status='canceled' WHERE user_id='${owner}'; INSERT INTO subscriptions(user_id,company_id,plan,status) SELECT '${member}',company_id,'team','active' FROM subscriptions WHERE user_id='${owner}';`);
 await check('free');
 sql(`UPDATE subscriptions SET status='active' WHERE user_id='${owner}'; UPDATE company_members SET removed_at=now() WHERE user_id='${member}'`);
 await check('free');
 console.log('PASS: effective-plan API follows active company, cancellation and removal; owner billing data not returned');
 fs.writeFileSync('../amida/review/implementation-effective-plan-20261204.json',JSON.stringify({local_only:true,active_business_member:'team',canceled_owner_with_stale_member_plan:'free',removed_member:'free',no_owner_billing_details:true,remaining:['Sponsor and invoice branding callers','Browser loading/error states','Full payment lifecycle']},null,2));
} finally {
 sql(`DELETE FROM subscriptions WHERE user_id='${member}'; UPDATE subscriptions SET status='active' WHERE user_id='${owner}'; UPDATE company_members SET removed_at=NULL WHERE user_id='${member}';`);
 await client.auth.signOut();
}
