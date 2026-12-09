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
  const page=await context.newPage()
  await page.route('**/rest/v1/clients?**',async route=>{
   if(!new URL(route.request().url()).searchParams.get('select')?.includes('invoices('))return route.continue()
   await route.fulfill({json:[{id:'test-client',name:'TEST currency client',archived_at:null,org_number:null,email:null,invoices:[
    {subtotal:30.25,currency:'EUR',exchange_rate:null},
    {subtotal:100.50,currency:'SEK',exchange_rate:null},
    {subtotal:0,currency:'USD',exchange_rate:11}]}]})
  })
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance?tab=clients',{waitUntil:'networkidle',timeout:60000})
   await expect(page.getByText('TEST currency client',{exact:true}).filter({visible:true})).toBeVisible()
   await expect(page.getByText('30.25 EUR · 100.5 SEK',{exact:false}).filter({visible:true})).toBeVisible()
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/implementation-client-totals-${role}-${width}-20261204.png`})
   cases.push({role,width,separateCurrencyAndCents:true,noOverflow:true});console.log('PASS client totals',role,width)
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-client-totals-browser-20261204.json',JSON.stringify({localOnly:true,controlledClientResponses:true,realCalculationAndRendering:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
