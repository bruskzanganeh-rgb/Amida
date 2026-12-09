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
  await page.route('**/rest/v1/gigs?**',async route=>{const url=new URL(route.request().url()),select=url.searchParams.get('select')||'';if(!select.startsWith('id,date,fee,fee_base,currency'))return route.continue();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
   {id:'11111111-1111-4111-8111-111111111111',date:`${year}-12-31`,fee:100,fee_base:null,currency:'EUR',project_name:'TEST Euro upcoming',client:null,gig_type:{name:'Concert'}},
   {id:'22222222-2222-4222-8222-222222222222',date:`${year}-12-31`,fee:500,fee_base:0,currency:'USD',project_name:'TEST Zero upcoming',client:null,gig_type:{name:'Concert'}},
   {id:'33333333-3333-4333-8333-333333333333',date:`${year}-12-31`,fee:200,fee_base:200,currency:'SEK',project_name:'TEST SEK upcoming',client:null,gig_type:{name:'Concert'}}])})})
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
   const card=page.locator('[data-slot="card"]').filter({has:page.getByText('Upcoming',{exact:true})})
   await expect(card).toContainText('100 EUR · 200 SEK',{timeout:60000})
   await expect(card.getByRole('link').filter({hasText:'TEST Euro upcoming'})).toContainText('100 EUR')
   await expect(card.getByRole('link').filter({hasText:'TEST Zero upcoming'})).toContainText('0 SEK')
   await card.scrollIntoViewIfNeeded();await expect.poll(()=>card.evaluate(el=>{let node:Element|null=el;while(node){if(Number(getComputedStyle(node).opacity)<0.99)return false;node=node.parentElement}return true})).toBe(true)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await card.screenshot({path:`../amida/review/implementation-upcoming-currency-${role}-${width}-20261204.png`})
   cases.push({role,width,unconvertedEur:100,baseTotal:200,verifiedZeroPreserved:true,noOverflow:true});console.log('PASS upcoming currency',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-upcoming-currency-browser-20261204.json',JSON.stringify({localOnly:true,controlledGigResponses:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
