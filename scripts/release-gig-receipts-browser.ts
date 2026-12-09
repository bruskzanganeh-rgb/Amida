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
   if(!new URL(route.request().url()).searchParams.has('gig_id'))return route.continue()
   if(fail)return route.fulfill({status:503,json:{message:'TEST unavailable'}})
   await route.fulfill({json:[
    {id:'one',date:'2026-12-01',supplier:'TEST Euro receipt',amount:30.25,currency:'EUR',amount_base:null,attachment_url:null,category:null},
    {id:'two',date:'2026-12-02',supplier:'TEST zero conversion',amount:50,currency:'USD',amount_base:0,attachment_url:null,category:null},
    {id:'three',date:'2026-12-03',supplier:'TEST SEK receipt',amount:100.50,currency:'SEK',amount_base:null,attachment_url:null,category:null}]})
  })
  for(const width of [390,1440]){
   fail=true;await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'networkidle',timeout:60000})
   const created=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft')&&r.request().method()==='POST')
   await page.getByRole('button',{name:'New event',exact:true}).click()
   const response=await created;assert.equal(response.status(),200);const id=(await response.json()).id
   try{
    const dialog=page.getByRole('dialog')
    if(width<1024)await dialog.getByRole('button',{name:'Next',exact:true}).click()
    await expect(dialog.getByRole('alert')).toContainText('Could not load linked receipts.')
    fail=false;await dialog.getByRole('button',{name:'Try again',exact:true}).click()
    await expect(dialog.getByText('TEST Euro receipt',{exact:true})).toBeVisible()
    await expect(dialog.getByText('30.25 EUR',{exact:true})).toBeVisible()
    await expect(dialog.getByText('100.5 SEK',{exact:true})).toBeVisible()
    await expect(dialog.getByText(/50 USD.*0 SEK/)).toBeVisible()
    await dialog.getByText('TEST Euro receipt',{exact:true}).scrollIntoViewIfNeeded()
    await dialog.screenshot({path:`../amida/review/implementation-gig-receipts-${role}-${width}-20261204.png`})
    cases.push({role,width,errorShown:true,retryRecovered:true,separateCurrencyAndZero:true});console.log('PASS gig receipts',role,width)
   }finally{await page.goto('about:blank');await auth.from('gigs').delete().eq('id',id)}
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-gig-receipts-browser-20261204.json',JSON.stringify({localOnly:true,controlledReceiptResponses:true,realDraftLifecycle:true,actualUploadsNotTested:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
