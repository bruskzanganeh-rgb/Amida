import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServerClient} from '@supabase/ssr';
const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json'));
const a=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json'));
assert.equal(config.API_URL,'http://127.0.0.1:58321');
const sql=q=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim();
const uid=a.member.id;assert.match(uid,/^[0-9a-f-]{36}$/);
const cid=sql(`SELECT company_id FROM company_members WHERE user_id='${uid}'`);
const jar=new Map();const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:cs=>cs.forEach(c=>jar.set(c.name,c.value))}});
const {error}=await client.auth.signInWithPassword(a.member);if(error)throw error;
const post=body=>fetch('http://127.0.0.1:3102/api/invitations/accept',{method:'POST',headers:{'content-type':'application/json',cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:JSON.stringify(body)});
try {
 sql(`BEGIN; UPDATE company_members SET removed_at=now() WHERE user_id='${uid}'; INSERT INTO company_invitations(company_id,invited_by,invited_email,token) VALUES ('${cid}','${a.owner.id}','${a.member.email}','release-api-invite-test'); COMMIT;`);
 assert.equal((await post({token:42})).status,400);
 assert.equal((await post({token:'does-not-exist'})).status,404);
 const response=await post({token:'release-api-invite-test'});const body=await response.json();
 assert.equal(response.status,200);assert.equal(body.success,true);assert.equal(body.company_id,cid);
 assert.equal((await post({token:'release-api-invite-test'})).status,400);
 const state=sql(`SELECT count(*) FROM company_invitations WHERE token='release-api-invite-test' AND used_by='${uid}' AND used_at IS NOT NULL`);assert.equal(state,'1');
 fs.writeFileSync('../amida/review/implementation-invitation-api-tests-20261204.json',JSON.stringify({local_only:true,checks:['invalid token type 400','unknown token 404','valid invitation 200 and correct company','repeat rejected 400','invitation consumed in database']},null,2));
 console.log('PASS: real API validates token, accepts once and persists consumed invitation');
} finally {sql(`BEGIN; DELETE FROM company_invitations WHERE token='release-api-invite-test'; UPDATE company_members SET removed_at=NULL WHERE user_id='${uid}'; COMMIT;`);await client.auth.signOut();}
