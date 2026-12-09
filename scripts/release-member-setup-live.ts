import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
import {chromium,expect} from '@playwright/test'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${accounts.owner.id}' AND removed_at IS NULL`)
 const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const width of [390,1440]){
  const email='password-'+randomUUID()+'@amida.example',oldPassword=randomBytes(24).toString('base64url'),newPassword=randomBytes(24).toString('base64url')
  const created=await admin.auth.admin.createUser({email,password:oldPassword,email_confirm:true});assert.ifError(created.error);const id=created.data.user!.id
  const jar=new Map<string,string>(),auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  let context:any
  try{
   sql(`INSERT INTO company_members(company_id,user_id,role,full_name) VALUES('${company}','${id}','member','TEST password'); INSERT INTO company_settings SELECT (jsonb_populate_record(NULL::company_settings,to_jsonb(s)||jsonb_build_object('id','${randomUUID()}','user_id','${id}','calendar_token','${randomUUID()}','onboarding_completed',false))).* FROM company_settings s WHERE user_id='${accounts.member.id}' LIMIT 1`)
   assert.ifError((await auth.auth.signInWithPassword({email,password:oldPassword})).error)
   context=await browser.newContext({viewport:{width,height:900}});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
   const page=await context.newPage();await page.goto('http://127.0.0.1:3102/setup-member',{waitUntil:'networkidle',timeout:60000})
   await page.locator('#password').fill(newPassword);await page.locator('#confirmPassword').fill(newPassword)
   await page.getByRole('button',{name:'Set password',exact:true}).click()
   await expect(page.locator('#fullName')).toBeVisible()
   await page.locator('#fullName').fill('TEST member completed')
   await page.locator('#phone').fill('123456')
   if(width===390) assert.equal(await page.locator('form').locator('input,button').evaluateAll((nodes:Element[])=>nodes.filter(n=>n.getBoundingClientRect().height<44).length),0)
   await page.screenshot({path:`../amida/review/member-setup-complete-${width}.png`,animations:'disabled'})
   await page.getByRole('button',{name:'Complete setup',exact:true}).click()
   await page.waitForURL('**/dashboard',{timeout:30000})
   await page.reload({waitUntil:'networkidle'})
   assert.equal(new URL(page.url()).pathname,'/dashboard')
   assert.equal(sql(`SELECT full_name FROM company_members WHERE user_id='${id}'`),'TEST member completed')
   assert.equal(sql(`SELECT phone||':'||onboarding_completed FROM company_settings WHERE user_id='${id}'`),'123456:true')
   const check=createClient(config.API_URL,config.ANON_KEY,{auth:{persistSession:false}})
   assert.ok((await check.auth.signInWithPassword({email,password:oldPassword})).error)
   assert.ifError((await check.auth.signInWithPassword({email,password:newPassword})).error)
   await check.auth.signOut({scope:'local'})
   cases.push({width,realPasswordChanged:true,nameAndPhoneSaved:true,reloadKeepsCompletedState:true})
   console.log('PASS real disposable member setup',width)
  }finally{
   await context?.close();await auth.auth.signOut({scope:'local'})
   sql(`DELETE FROM company_settings WHERE user_id='${id}'; DELETE FROM company_members WHERE user_id='${id}'`)
   const removed=await admin.auth.admin.deleteUser(id);assert.ifError(removed.error)
  }
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-member-setup-live-20261204.json',JSON.stringify({localOnly:true,disposableUsersRemoved:true,noExistingPasswordChanged:true,noPasswordsRecorded:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
