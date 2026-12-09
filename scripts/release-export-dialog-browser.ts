import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:20000})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const role of ['free','owner','member']){
  const jar=new Map<string,string>(),account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();let fail=true
  await page.route('**/rest/v1/expenses?**',async route=>{
   const select=new URL(route.request().url()).searchParams.get('select')?.replace(/\s/g,'')
   if(select!=='date,amount,currency,amount_base,attachment_url')return route.continue()
   if(fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'TEST unavailable'})})
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
    {date:'2026-12-01',amount:30.25,currency:'EUR',amount_base:null,attachment_url:'test-receipt'},
    {date:'2026-12-02',amount:50,currency:'USD',amount_base:0,attachment_url:null},
    {date:'2026-12-03',amount:100.50,currency:'SEK',amount_base:null,attachment_url:null}])})
  })
  for(const width of [390,1440]){
   fail=true;await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/expenses',{waitUntil:'networkidle',timeout:60000})
   // Legacy dialog is mounted behind this event; no user-visible launcher is assumed.
   await page.evaluate(()=>window.dispatchEvent(new Event('export-expenses')))
   const dialog=page.getByRole('dialog')
   await expect(dialog.getByRole('alert')).toContainText('Could not load expenses.')
   fail=false;await dialog.getByRole('button',{name:'Try again',exact:true}).click()
   await expect(dialog).toContainText('30.25 EUR · 100.5 SEK')
   await expect(dialog.getByRole('button',{name:/ZIP/i})).toBeEnabled()
   assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth),false)
   await dialog.screenshot({path:`../amida/review/implementation-export-dialog-${role}-${width}-20261204.png`})
   await dialog.getByRole('button',{name:'Close',exact:true}).first().click()
   cases.push({role,width,errorShown:true,retryRecovered:true,separateCurrencyAndCents:true,noOverflow:true});console.log('PASS export dialog',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-export-dialog-browser-20261204.json',JSON.stringify({localOnly:true,controlledExpenseResponses:true,legacyDialogOpenedViaExistingEvent:true,doesNotVerifyNavigationOrActualDownloads:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
