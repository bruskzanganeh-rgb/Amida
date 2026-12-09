import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync,spawnSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
const sql=(query:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const company=randomUUID(),email=`integration-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!',configKey='e2e_test_'+randomUUID().replaceAll('-','')
 const created=await service.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(created.error);const user=created.data.user!.id
 const otherCompany=randomUUID(),otherEmail=`integration-${randomUUID()}@example.invalid`,otherPassword=randomUUID()+'Aa1!'
 const second=await service.auth.admin.createUser({email:otherEmail,password:otherPassword,email_confirm:true});assert.ifError(second.error);const otherUser=second.data.user!.id
 let result:number|null=null
 try{
  sql(`INSERT INTO companies(id,company_name) VALUES('${company}','Isolated API integration'); INSERT INTO company_members(company_id,user_id,role) VALUES('${company}','${user}','owner'); INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed,calendar_token) VALUES('${user}','Integration','','','${email}','','','SEK',true,'${randomUUID()}'); INSERT INTO subscriptions(user_id,company_id,plan,status) VALUES('${user}','${company}','pro','active'); INSERT INTO admin_users(user_id) VALUES('${user}');`)
  sql(`INSERT INTO companies(id,company_name) VALUES('${otherCompany}','Other isolated company'); INSERT INTO company_members(company_id,user_id,role) VALUES('${otherCompany}','${otherUser}','owner');`)
  const env={...process.env,AMIDA_LOCAL_INTEGRATION:'1',AMIDA_TEST_BASE_URL:'http://127.0.0.1:3102',NEXT_PUBLIC_SUPABASE_URL:config.API_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY:config.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:config.SERVICE_ROLE_KEY,E2E_EMAIL:email,E2E_PASSWORD:password,AMIDA_TEST_COMPANY_ID:company,AMIDA_TEST_OWNER_ID:user,AMIDA_TEST_OTHER_COMPANY_ID:otherCompany,AMIDA_TEST_OTHER_USER_ID:otherUser,AMIDA_OTHER_EMAIL:otherEmail,AMIDA_OTHER_PASSWORD:otherPassword,AMIDA_TEST_CONFIG_KEY:configKey}
  const testFiles=process.argv.includes('--mail-only')?['tests/integration/settings-test-mail.test.ts','tests/integration/admin-mail-reconciliation.test.ts','tests/integration/mail-archive-capacity.test.ts','tests/integration/mail-quota.test.ts','tests/integration/operational-history.test.ts','tests/integration/invoice-mail-api.test.ts','tests/integration/rls-isolation.test.ts']: ['tests/integration/settings-test-mail.test.ts','tests/integration/admin-mail-reconciliation.test.ts','tests/integration/mail-archive-capacity.test.ts','tests/integration/mail-quota.test.ts','tests/integration/operational-history.test.ts','tests/integration/invoice-mail-api.test.ts','tests/integration/tiers-api.test.ts','tests/integration/calendar-feed-api.test.ts','tests/integration/admin-api.test.ts','tests/integration/usage-api.test.ts','tests/integration/rls-isolation.test.ts','tests/integration/rls-verification.test.ts']
  result=spawnSync('npx',['vitest','run',...testFiles,'--no-file-parallelism'],{env,stdio:'inherit'}).status
 }finally{
  sql(`DELETE FROM activity_events WHERE user_id='${user}'; DELETE FROM ai_usage_logs WHERE user_id='${user}'; DELETE FROM user_sessions WHERE user_id='${user}'; DELETE FROM platform_config WHERE key='${configKey}'; DELETE FROM usage_tracking WHERE user_id='${user}'; DELETE FROM admin_users WHERE user_id='${user}'; DELETE FROM company_settings WHERE user_id='${user}'; DELETE FROM subscriptions WHERE user_id='${user}'; DELETE FROM company_members WHERE user_id='${user}'; DELETE FROM companies WHERE id='${company}';`)
  sql(`DELETE FROM company_members WHERE user_id='${otherUser}'; DELETE FROM companies WHERE id='${otherCompany}';`)
  assert.ifError((await service.auth.admin.deleteUser(otherUser)).error)
  assert.ifError((await service.auth.admin.deleteUser(user)).error)
 }
 fs.writeFileSync(process.argv.includes('--mail-only')?'../amida/review/implementation-mail-integration-run-20261205.json':'../amida/review/implementation-integration-api-run-20261204.json',JSON.stringify({localOnly:true,freshDisposableAccount:true,fixturesCleaned:true,exitCode:result,scope:process.argv.includes('--mail-only')?['mail-quota','operational-history','invoice-mail-local-capture','tenant-isolation']:['mail-quota','operational-history','invoice-mail-local-capture','tiers','calendar','admin','usage','tenant-isolation','security-metadata','anonymous-access'],remaining:'Business private/shared and further valid write cases'},null,2))
 process.exitCode=result===0?0:1
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
