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
  await page.route('**/rest/v1/gigs?**',async route=>{const select=new URL(route.request().url()).searchParams.get('select')||'';if(!select.includes('position:positions'))return route.continue();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
   {id:'one',date:`${year}-10-01`,status:'completed',fee:100,fee_base:null,currency:'EUR',total_days:1,project_name:'TEST unconverted gig',position_id:null,position:null,client:{id:'one',name:'TEST unconverted client'},gig_type:{name:'Concert'}},
   {id:'two',date:`${year}-10-01`,status:'paid',fee:500,fee_base:0,currency:'USD',total_days:1,project_name:'TEST zero gig',position_id:null,position:null,client:{id:'two',name:'TEST zero client'},gig_type:{name:'Concert'}},
   {id:'three',date:`${year}-10-01`,status:'paid',fee:200.25,fee_base:200.25,currency:'SEK',total_days:1,project_name:'TEST known gig',position_id:null,position:null,client:{id:'three',name:'TEST known client'},gig_type:{name:'Concert'}}])})})
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance?tab=analytics',{waitUntil:'domcontentloaded',timeout:60000})
   const cardFor=(label:string)=>page.locator('[data-slot="card"]').filter({has:page.locator('[data-slot="card-title"]').filter({hasText:new RegExp('^'+label+'$')})})
   const completed=cardFor('Completed revenue'),average=cardFor('Avg per day'),ranking=cardFor('Best paying per day')
   await expect(completed).toContainText('100 EUR · 200.25 SEK',{timeout:60000})
   await expect(average).toContainText('—')
   const pending=page.getByRole('status').filter({hasText:'These fees need a verified conversion.'})
   await expect(pending).toContainText('TEST unconverted gig');await expect(pending).toContainText('100 EUR')
   await expect(ranking).toContainText('TEST known gig');await expect(ranking).not.toContainText('TEST unconverted gig');await expect(ranking).toContainText('200.25')
   await completed.scrollIntoViewIfNeeded();await expect.poll(()=>completed.evaluate(el=>{let node:Element|null=el;while(node){if(Number(getComputedStyle(node).opacity)<0.99)return false;node=node.parentElement}return true})).toBe(true)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await completed.locator('..').screenshot({path:`../amida/review/implementation-analytics-currency-${role}-${width}-20261204.png`})
   cases.push({role,width,originalCurrencyVisible:true,missingConversionProjectVisible:true,incompleteAverageNotMisleading:true,rankingUsesComparableAmounts:true,centsPreserved:true,noOverflow:true});console.log('PASS analytics currency',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-analytics-currency-browser-20261204.json',JSON.stringify({localOnly:true,controlledGigResponses:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
