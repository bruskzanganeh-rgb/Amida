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
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  const pattern='**/rest/v1/*';let failedTable='companies',attempts:string[]=[]
  const rejectWrite=async (route:any)=>{
   if(route.request().method()!=='PATCH')return route.continue()
   const url=new URL(route.request().url()),table=url.pathname.split('/').pop()!;attempts.push(table)
   const key=table==='company_members'?'user_id':'id',value=url.searchParams.get(key)?.replace(/^eq\./,'')
   assert.ok(value)
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(table===failedTable?null:{[key]:value})})
  }
  await page.route(pattern,rejectWrite)
  const error='Your changes could not all be confirmed. Please try saving again.'
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   const writeTables=role==='member'?['company_members','company_settings']:['companies','company_members','company_settings']
   for(const table of writeTables){
    failedTable=table;attempts=[]
    await page.goto('http://127.0.0.1:3102/settings?tab=company',{waitUntil:'networkidle',timeout:60000})
    await page.locator('#full_name').fill('TEST unsaved name')
    await page.getByRole('button',{name:'Save settings',exact:true}).click()
    await expect(page.getByText(error,{exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Save settings',exact:true})).toBeEnabled()
    await expect(page.locator('#full_name')).toHaveValue('TEST unsaved name')
    await expect(page.getByText('Settings saved!',{exact:true})).toHaveCount(0)
    assert.deepEqual(attempts,writeTables.slice(0,writeTables.indexOf(table)+1))
   }
   await page.reload({waitUntil:'networkidle'})
   const language=page.getByRole('combobox').filter({hasText:'English'});await language.click();await page.getByRole('option',{name:'Svenska',exact:true}).click()
   await expect(page.getByText(error,{exact:true})).toBeVisible();await expect(language).toBeEnabled();await expect(language).toContainText('English')
   assert.equal((await context.cookies()).find(c=>c.name==='NEXT_LOCALE')?.value==='sv',false)
   const timezone=page.getByRole('combobox').filter({hasText:'Europe/Stockholm'});await timezone.click();await page.getByRole('option',{name:'Europe/London (GMT/BST)',exact:true}).click()
   await expect(timezone).toBeEnabled();await expect(timezone).toContainText('Europe/Stockholm')
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/implementation-settings-unconfirmed-${role}-${width}-20261204.png`})
   await page.unroute(pattern,rejectWrite)
   await timezone.click();await page.getByRole('option',{name:'Europe/London (GMT/BST)',exact:true}).click()
   await expect(page.getByRole('combobox',{name:'Timezone',exact:true})).toContainText('Europe/London')
   assert.equal(sql(`SELECT timezone FROM company_settings WHERE user_id='${account.id}'`),'Europe/London')
   await page.getByRole('combobox',{name:'Timezone',exact:true}).click();await page.getByRole('option',{name:'Europe/Stockholm (CET/CEST)',exact:true}).click()
   await expect(page.getByRole('combobox',{name:'Timezone',exact:true})).toContainText('Europe/Stockholm')
   assert.equal(sql(`SELECT timezone FROM company_settings WHERE user_id='${account.id}'`),'Europe/Stockholm')
   await page.route(pattern,rejectWrite)
   evidence.push({role,width,realTimezoneSaveAndRestore:true,companyNamePreferencesNullResponsesRejected:true,noFalseSuccess:true,saveButtonReleased:true,unsavedNameKept:true,languageFailureDoesNotReloadOrChangeCookie:true,timezoneFailureKeepsOriginal:true})
   console.log('PASS settings failed writes',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-settings-unconfirmed-${role}-20261204.json`,JSON.stringify({localOnly:true,writesIntercepted:true,limits:['Successful real settings saves and Business member company editing still require verification'],cases:evidence},null,2))
 }finally{sql(`UPDATE company_settings SET timezone='${originalTimezone}' WHERE user_id='${account.id}'`);await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
