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
  const page=await context.newPage();let fail=true;const queryFilters:string[]=[]
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles'}).format(new Date())
  const day=(offset:number)=>{const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10)}
  await page.route('**/rest/v1/invoices?**',async route=>{const url=new URL(route.request().url());if(url.searchParams.get('limit')!=='8'||!url.searchParams.get('select')?.includes('total_base'))return route.continue();queryFilters.push(url.searchParams.get('user_id')||'all');if(fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'TEST unavailable'})});return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
   {id:'one',invoice_number:1,total:30,total_base:null,currency:'EUR',due_date:day(-1),status:'sent',client:{name:'TEST yesterday'}},
   {id:'two',invoice_number:2,total:20,total_base:0,currency:'USD',due_date:day(0),status:'sent',client:{name:'TEST today'}},
   {id:'three',invoice_number:3,total:100,total_base:100,currency:'SEK',due_date:day(1),status:'sent',client:{name:'TEST tomorrow'}}])})})
  for(const width of [390,1440]){
   fail=true;await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
   const title=page.getByText('Next 8 unpaid · incl. VAT',{exact:true});const card=page.locator('[data-slot="card"]').filter({has:title})
   await expect(card.getByRole('alert')).toContainText('Could not load unpaid invoices.',{timeout:60000});await expect(card.getByText('All paid!',{exact:true})).toHaveCount(0)
   fail=false;await card.getByRole('button',{name:'Try again',exact:true}).click();await expect(card.getByText('TEST tomorrow')).toBeVisible()
   await expect(card).toContainText('30 EUR · 100 SEK');await expect(card).toContainText('1d');await expect(card).toContainText('Today');await expect(card).toContainText('1 d late')
   await card.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await expect.poll(()=>card.evaluate(el=>{let node:Element|null=el;while(node){if(Number(getComputedStyle(node).opacity)<0.99)return false;node=node.parentElement}return true})).toBe(true)
   await card.screenshot({path:`../amida/review/implementation-unpaid-widget-${role}-${width}-20261204.png`})
   cases.push({role,width,errorNotAllPaid:true,retryRecovered:true,separateForeignTotal:true,verifiedZeroPreserved:true,calendarDaysCorrect:true,noOverflow:true});console.log('PASS unpaid widget',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-unpaid-widget-browser-20261204.json',JSON.stringify({localOnly:true,invoiceResponsesControlledForDateCurrencyAndErrorCases:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
