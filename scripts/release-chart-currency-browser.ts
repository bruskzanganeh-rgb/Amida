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
  const context=await browser.newContext({timezoneId:'America/Los_Angeles',reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();const year=new Date().getFullYear()
  await page.route('**/rest/v1/gigs?**',async route=>{const url=new URL(route.request().url()),select=url.searchParams.get('select')||'';if(!select.startsWith('date,')||!select.includes('fee_base,currency'))return route.continue();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
   {date:`${year}-12-31`,start_date:null,fee:100,fee_base:null,currency:'EUR',total_days:2,gig_dates:[{date:`${year}-12-31`},{date:`${year+1}-01-01`}]},
   {date:`${year}-10-01`,start_date:null,fee:500,fee_base:0,currency:'USD',total_days:1,gig_dates:[]},
   {date:`${year}-10-01`,start_date:null,fee:200,fee_base:200,currency:'SEK',total_days:1,gig_dates:[]}])})})
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance?tab=analytics',{waitUntil:'domcontentloaded',timeout:60000})
   const card=page.locator('[data-slot="card"]').filter({has:page.getByRole('button',{name:'Worked',exact:true})})
   await expect(card.getByRole('status')).toContainText('100 EUR',{timeout:60000});await expect(card).toContainText('200 SEK')
   await card.getByRole('button',{name:'Worked',exact:true}).click();await expect(card.getByRole('status')).toContainText('50 EUR');await expect(card).toContainText('200 SEK')
   await card.scrollIntoViewIfNeeded();await expect.poll(()=>card.evaluate(el=>{let node:Element|null=el;while(node){if(Number(getComputedStyle(node).opacity)<0.99)return false;node=node.parentElement}return true})).toBe(true)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await card.screenshot({path:`../amida/review/implementation-chart-currency-${role}-${width}-20261204.png`})
   cases.push({role,width,invoiceUnconverted:100,workedUnconvertedWithinYear:50,baseTotal:200,verifiedZeroPreserved:true,noOverflow:true});console.log('PASS chart currency',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-chart-currency-browser-20261204.json',JSON.stringify({localOnly:true,controlledGigResponses:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
