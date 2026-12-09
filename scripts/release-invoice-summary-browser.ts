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
  await page.route('**/rest/v1/gigs?**',async route=>{const select=new URL(route.request().url()).searchParams.get('select')||'';if(!['fee,fee_base,currency','date,status,fee,fee_base,currency'].includes(select))return route.continue();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([
   {date:`${year}-10-01`,status:'invoiced',fee:100,fee_base:null,currency:'EUR'},
   {date:`${year}-10-01`,status:'paid',fee:500,fee_base:0,currency:'USD'},
   {date:`${year}-10-01`,status:'paid',fee:200.25,fee_base:200.25,currency:'SEK'}])})})
  await page.route('**/rest/v1/invoices?**',async route=>{if(route.request().method()==='PATCH')return route.fulfill({status:200,contentType:'application/json',body:'[]'});const select=new URL(route.request().url()).searchParams.get('select')||'';if(!select.includes('*'))return route.continue();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(['EUR','SEK'].map((currency,index)=>({id:`11111111-1111-4111-8111-11111111111${index}`,invoice_number:100+index,invoice_date:`${year}-12-01`,due_date:`${year+1}-01-01`,subtotal:index?100.25:30.5,total:index?125.31:38.13,total_base:null,exchange_rate:null,currency,status:'sent',vat_rate:25,vat_amount:0,client_id:'test',user_id:account.id,client:{id:'test',name:'TEST summary',email:null,invoice_language:'en'}})))})})
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance?tab=invoices',{waitUntil:'domcontentloaded',timeout:60000})
   const cardFor=(label:string)=>page.locator('[data-slot="card"]').filter({has:page.getByText(label,{exact:true})})
   const invoiced=cardFor(`Invoiced gigs · ${year}`),paid=cardFor(`Paid gigs · ${year}`),unpaid=cardFor('Unpaid · excl. VAT')
   await expect(invoiced).toContainText('100 EUR',{timeout:60000});await expect(invoiced).toContainText('200.25 SEK')
   await expect(paid).toContainText('200.25 SEK');await expect(paid).not.toContainText('500')
   await expect(unpaid).toContainText('30.5 EUR');await expect(unpaid).toContainText('100.25 SEK')
   await invoiced.scrollIntoViewIfNeeded();await expect.poll(()=>invoiced.evaluate(el=>{let node:Element|null=el;while(node){if(Number(getComputedStyle(node).opacity)<0.99)return false;node=node.parentElement}return true})).toBe(true)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await invoiced.locator('..').screenshot({path:`../amida/review/implementation-invoice-summary-${role}-${width}-20261204.png`})
   cases.push({role,width,separateOriginalCurrency:true,verifiedZeroPreserved:true,netReceivables:true,centsPreserved:true,noOverflow:true});console.log('PASS invoice summary',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-invoice-summary-browser-20261204.json',JSON.stringify({localOnly:true,controlledGigResponses:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
