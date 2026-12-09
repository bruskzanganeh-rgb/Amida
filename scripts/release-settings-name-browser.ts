import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:20000})
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`)
 const originalTimezone=sql(`SELECT timezone FROM company_settings WHERE user_id='${account.id}'`);assert.equal(originalTimezone,'Europe/Stockholm')
 const base=sql(`SELECT base_currency FROM companies WHERE id='${company}'`);assert.equal(base,'SEK')
 const companyName=sql(`SELECT company_name FROM companies WHERE id='${company}'`)
 const id=randomUUID(),supplier='TEST edit '+id.slice(0,8),jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 const originalName=JSON.parse(sql(`SELECT to_jsonb(m)::text FROM company_members m WHERE user_id='${account.id}' AND removed_at IS NULL`)).full_name
 const quote=(v:string|null)=>v===null?'NULL':"'"+v.replaceAll("'","''")+"'"
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  for(const width of [390,1440]){
   const updates:string[]=[]
   const listener=(request:any)=>{if(request.method()==='PATCH'&&request.url().includes('/rest/v1/'))updates.push(new URL(request.url()).pathname.split('/').pop()!)}
   page.on('request',listener)
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/settings?tab=company',{waitUntil:'networkidle',timeout:60000})
   const editedName=`Saved${width} TEST ${role}`
   await page.locator('#full_name').fill(editedName)
   if(role==='member') await expect(page.locator('#company_name')).toBeDisabled()
   const pattern='**/rest/v1/company_members?*'
   await page.route(pattern,route=>route.request().method()==='PATCH'?route.fulfill({status:200,contentType:'application/json',body:'null'}):route.continue())
   await page.getByRole('button',{name:'Save name',exact:true}).click()
   await expect(page.getByRole('button',{name:'Save name',exact:true})).toBeEnabled()
   await expect(page.locator('#full_name')).toHaveValue(editedName)
   assert.notEqual(sql(`SELECT full_name FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`),editedName)
   await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
   await page.unroute(pattern)
   updates.length=0
   await page.getByRole('button',{name:'Save name',exact:true}).click()
   await expect(page.getByText('Settings saved!',{exact:true})).toBeVisible()
   await expect(page.getByRole('button',{name:'Save name',exact:true})).toBeEnabled()
   assert.equal(sql(`SELECT full_name FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`),editedName)
   const expectedCompany=companyName
   assert.equal(sql(`SELECT company_name FROM companies WHERE id='${company}'`),expectedCompany)
   assert.deepEqual(updates,['company_members'])
   await expect(page.getByRole('button').filter({has:page.getByText(`Saved${width}`,{exact:true})})).toBeVisible()
   await page.reload({waitUntil:'networkidle'});await expect(page.locator('#full_name')).toHaveValue(editedName);await expect(page.locator('#company_name')).toHaveValue(expectedCompany)
   await page.locator('#company_name').scrollIntoViewIfNeeded()
   await page.screenshot({path:`../amida/review/implementation-settings-name-${role}-${width}-20261204.png`})
   evidence.push({role,width,realNameSave:true,headerUpdatesWithoutReload:true,companyUnchanged:true,failedSaveRetainsInput:true,memberCompanyReadonly:role==='member',onlyAuthorizedWrites:true,reloadPersists:true})
   page.off('request',listener);console.log('PASS real settings',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-settings-name-${role}-20261204.json`,JSON.stringify({localOnly:true,restoredAfterTest:true,cases:evidence},null,2))
 }finally{
  sql(`UPDATE company_members SET full_name=${quote(originalName)} WHERE user_id='${account.id}' AND removed_at IS NULL; UPDATE companies SET company_name=${quote(companyName)} WHERE id='${company}'`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
