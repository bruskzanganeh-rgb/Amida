// Synthetic accounts only; refuses every endpoint except this dedicated local stack.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json', 'utf8'));
if (config.API_URL !== 'http://127.0.0.1:58321') throw new Error('Unexpected database endpoint');
const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {auth:{persistSession:false}});
const path = '.release-test/supabase/.env.local.accounts.json';
const saved = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path,'utf8')) : {};
const {data: existing, error} = await admin.auth.admin.listUsers();
if(error) throw error;
for(const role of ['free','pro','owner','member']) {
 const email = `release-${role}@amida.example`;
 let user = existing.users.find(u => u.email === email);
 if(!user) {
   const password=crypto.randomBytes(24).toString('base64url');
   const result=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:`Release ${role}`}});
   if(result.error) throw result.error;
   user=result.data.user; saved[role]={email,password,id:user.id};
   fs.writeFileSync(path,JSON.stringify(saved,null,2),{mode:0o600});
 }
 if(!saved[role] || saved[role].id!==user.id) throw new Error(`Account ${role} exists without matching local credentials; refusing reset`);
 const client=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}});
 const result=await client.auth.signInWithPassword({email,password:saved[role].password});
 if(result.error) throw result.error;
 console.log(`${role}: authenticated with synthetic local account`);
 const membership=await client.from('company_members').select('role,company_id').eq('user_id',user.id);
 if(membership.error) throw membership.error;
 if(membership.data.length !== 1) throw new Error(`Unexpected memberships for ${role}`);
 const expected=role==='member'?'member':'owner';
 if(membership.data[0].role!==expected) throw new Error(`Unexpected role for ${role}`);
 console.log(`${role}: own membership visible with expected ${expected} role`);
 await client.auth.signOut();
}
