import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
import {request} from '@playwright/test'
import {resolveRejectedAdminSetup} from '../lib/admin-user-setup'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const email=`validation-admin-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!'
 const created=await service.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(created.error);const adminId=created.data.user!.id
 let targetId:string|undefined,context:any
 const targetEmail=`validation-target-${randomUUID()}@example.invalid`
 try{
  sql(`INSERT INTO admin_users(user_id) VALUES('${adminId}')`)
  const jar=new Map<string,string>()
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email,password})).error)
  context=await request.newContext({extraHTTPHeaders:{Cookie:[...jar].map(([name,value])=>`${name}=${value}`).join('; ')}})
  const requestId=randomUUID(), invalidEmail='invalid-'+randomUUID()
  const registered=await service.rpc('register_admin_setup_request',{p_request_id:requestId,p_admin_id:adminId,p_email:invalidEmail,p_company_name:'',p_owner_user_id:null,p_mode:'create'});assert.ifError(registered.error)
  // App validation already rejects this email format. Call the local provider directly
  // to exercise a real provider rejection with the production resolution helper.
  const rejected=await service.auth.admin.createUser({email:invalidEmail,password:randomUUID()+'Aa1!',email_confirm:true})
  targetId=rejected.data.user?.id
  assert.ok(rejected.error);console.log('Provider validation',rejected.error.code,rejected.error.status)
  assert.equal(await resolveRejectedAdminSetup(service as any,requestId,adminId,rejected.error),true)
  const status=sql(`SELECT status FROM admin_setup_requests WHERE admin_id='${adminId}'`)
  assert.equal(status,'rejected','Provider validation failure must be definitively recorded')
  const second=await context.post('http://127.0.0.1:3102/api/admin/users',{data:{email:targetEmail,password:randomUUID()+'Aa1!',mode:'create'}})
  const result=await second.json();targetId=result.userId;assert.equal(second.status(),200);assert.equal(result.success,true)
  assert.equal(sql(`SELECT count(*) FROM company_settings WHERE user_id='${targetId}'`),'1')
  assert.equal(sql(`SELECT string_agg(status,',' ORDER BY created_at) FROM admin_setup_requests WHERE admin_id='${adminId}'`),'rejected,completed')
  const pending=await context.get('http://127.0.0.1:3102/api/admin/users/setup-recovery');assert.deepEqual((await pending.json()).requests,[])
  fs.writeFileSync('../amida/review/implementation-admin-validation-http-20261204.json',JSON.stringify({localOnly:true,providerRejectedInvalidEmail:true,providerRejectionExercisedDirectly:true,correctedRequestSucceeded:true,settingsPersisted:true,pendingEmpty:true},null,2))
  console.log('PASS real provider rejection + production resolver -> corrected HTTP request -> completed setup')
 }finally{
  if(context)await context.dispose()
  sql(`DELETE FROM admin_setup_requests WHERE admin_id='${adminId}'; DELETE FROM admin_users WHERE user_id='${adminId}'`)
  for(const id of [targetId,adminId].filter(Boolean)){sql(`DELETE FROM company_settings WHERE user_id='${id}'`);assert.ifError((await service.auth.admin.deleteUser(id!)).error)}
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
