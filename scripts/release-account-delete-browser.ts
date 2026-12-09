import fs from 'node:fs'
import {chromium,expect} from '@playwright/test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function run(width:number){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const admin=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const email=`delete-${randomUUID()}@example.invalid`,password=randomUUID()+'Aa1!',company=randomUUID()
 const created=await admin.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(created.error);const user=created.data.user!.id
 const path=`${user}/deletion-test.pdf`
 sql(`INSERT INTO companies(id,company_name) VALUES('${company}','Deletion disposable'); INSERT INTO company_members(company_id,user_id,role) VALUES('${company}','${user}','owner'); INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed,locale) VALUES('${user}','Deletion','','','${email}','','','SEK',true,'en'); INSERT INTO expenses(user_id,company_id,date,supplier,amount,attachment_url) VALUES('${user}','${company}','2026-12-05','Deletion test',10,'${path}');`)
 assert.ifError((await admin.storage.from('expenses').upload(path,Buffer.from('local test file'),{contentType:'application/pdf'})).error)
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(({name,value})=>jar.set(name,value))}})
 assert.ifError((await client.auth.signInWithPassword({email,password})).error)
 const browser=await chromium.launch({headless:true})
 const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'})
 await context.addCookies([{name:'NEXT_LOCALE',value:'en',url:'http://127.0.0.1:3102'}])
 await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 const page=await context.newPage();page.setDefaultTimeout(20000)
 let deleted=false,blockChecks=true
 try{
  await page.route('**/api/account',async route=>{
   if(route.request().method()!=='DELETE')return route.continue()
   try { const response=await route.fetch({timeout:60000});assert.equal(response.status(),200);deleted=true;await route.abort('failed') } catch { console.log('DELETE interception failed'); }
  })
  await page.route('**/api/account/deletion-receipt',async route=>{
   if(deleted&&blockChecks&&route.request().method()==='PUT')return route.abort('failed')
   return route.continue()
  })
  await page.goto('http://127.0.0.1:3102/settings?tab=account',{waitUntil:'domcontentloaded'})
  await page.getByRole('tab',{name:'Account',exact:true}).click()
  await page.getByRole('button',{name:'Delete my account',exact:true}).click()
  const dialog=page.getByRole('alertdialog')
  await dialog.locator('#delete-confirm').fill('DELETE')
  await dialog.getByRole('button',{name:'Delete my account',exact:true}).click()
  await expect.poll(()=>deleted,{timeout:60000}).toBe(true)
  await expect.poll(()=>sql(`SELECT count(*) FROM auth.users WHERE id='${user}'`)).toBe('0')
  assert.equal(await page.evaluate(uid=>!!sessionStorage.getItem('amida-deletion-receipt:'+uid),user),true)
  blockChecks=false
  await context.clearCookies()
  await page.goto('http://127.0.0.1:3102/login',{waitUntil:'domcontentloaded'})
  await expect(page.getByText('Your previous account deletion is confirmed.',{exact:true})).toBeVisible()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await page.screenshot({path:`../amida/review/implementation-deletion-reload-${width}-20261205.png`})
  assert.equal(await page.evaluate(uid=>sessionStorage.getItem('amida-deletion-receipt:'+uid),user),null)
  assert.equal(sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='expenses' AND name='${path}'`),'0')
  sql(`DELETE FROM account_deletion_receipts WHERE user_id='${user}'; DELETE FROM account_deletion_progress WHERE user_id='${user}';`)
  console.log(`PASS ${width}: actual settings deletion, lost response/checks, reload without auth, confirmed receipt`)
 }catch(error){await page.screenshot({path:'../amida/review/implementation-deletion-browser-diagnostic-20261205.png'});console.log('Diagnostic path:',new URL(page.url()).pathname);console.log('Tabs:',await page.getByRole('tab').allTextContents());throw error}finally{await page.unrouteAll({behavior:'ignoreErrors'});await context.close();await browser.close()}
}
async function main(){for(const width of [390,1440])await run(width)}
main().catch(e=>{console.error(e.message);process.exitCode=1})
