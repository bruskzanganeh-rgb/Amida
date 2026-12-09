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
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles'}).format(new Date());const next=new Date(today+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);const tomorrow=next.toISOString().slice(0,10)
  await page.route('**/rest/v1/gigs?**',async route=>{const select=new URL(route.request().url()).searchParams.get('select')||'';if(select.includes('response_deadline'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
   {id:'one',date:tomorrow,fee:100,currency:'EUR',status:'pending',response_deadline:tomorrow,client:{name:'TEST EUR request'}},
   {id:'two',date:tomorrow,fee:0,currency:'USD',status:'pending',response_deadline:today,client:{name:'TEST Zero request'}}])});return route.continue()})
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
   const card=page.locator('[data-slot="card"]').filter({has:page.getByText('Requires your attention',{exact:true})})
   await expect(card).toContainText('100 EUR',{timeout:60000});await expect(card).toContainText('0 USD');await expect(card).toContainText('1d');await expect(card).toContainText('Today!')
   await card.scrollIntoViewIfNeeded();await expect.poll(()=>card.evaluate(el=>{let node:Element|null=el;while(node){if(Number(getComputedStyle(node).opacity)<0.99)return false;node=node.parentElement}return true})).toBe(true)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await card.screenshot({path:`../amida/review/implementation-pending-currency-${role}-${width}-20261204.png`})
   cases.push({role,width,originalEur:100,zeroUsdPreserved:true,replyTomorrowAndTodayCorrect:true,verifiedZeroPreserved:true,noOverflow:true});console.log('PASS pending currency',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-pending-currency-browser-20261204.json',JSON.stringify({localOnly:true,controlledGigResponses:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
