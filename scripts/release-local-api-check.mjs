import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {createServerClient} from '@supabase/ssr';
const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json'));
const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json'));
assert.equal(config.API_URL,'http://127.0.0.1:58321');
for(const role of ['free','pro','owner','member']) {
 const jar=new Map();
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}});
 const {error}=await client.auth.signInWithPassword(accounts[role]);
 if(error) throw error;
 const response=await fetch('http://127.0.0.1:3102/api/company/members',{headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}});
 assert.equal(response.status,200,`${role}: API response`);
 const result=await response.json();
 const expected=role==='owner'||role==='member'?['owner','member']:[role];
 assert.deepEqual(result.members.map(m=>m.user_id).sort(),expected.map(r=>accounts[r].id).sort());
 assert(result.members.every(m=>m.email?.endsWith('@amida.example')));
 console.log(`${role}: app API returned exactly ${expected.length} correct synthetic member(s)`);
 if(role==='member') {
   const headers={cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')};
   const recompute=await fetch('http://127.0.0.1:3102/api/settings/recompute-base-amounts',{method:'POST',headers});
   assert.equal(recompute.status,403,'Member cannot recompute company amounts');
   const uid=accounts.member.id;
   assert.match(uid,/^[0-9a-f-]{36}$/);
   const setRemoved=value=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1','-c',`UPDATE public.company_members SET removed_at=${value} WHERE user_id='${uid}'`],{stdio:'pipe'});
   try {
     setRemoved('now()');
     const removed=await fetch('http://127.0.0.1:3102/api/company/members',{headers});
     assert.equal(removed.status,404,'Removed member has no team access');
     const denied=await fetch('http://127.0.0.1:3102/api/settings/recompute-base-amounts',{method:'POST',headers});
     assert.equal(denied.status,403,'Removed member cannot recompute');
     console.log('Member and removed member: sensitive API actions correctly denied');
   } finally {setRemoved('NULL');}
 }
 await client.auth.signOut();
}
const anonymous=await fetch('http://127.0.0.1:3102/api/company/members');
assert.equal(anonymous.status,401);console.log('Anonymous: correctly rejected (401)');
