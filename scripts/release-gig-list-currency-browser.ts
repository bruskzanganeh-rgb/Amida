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
  await page.route('**/rest/v1/gigs?**',async route=>{
   if(route.request().method()!=='GET'||!new URL(route.request().url()).searchParams.get('select')?.includes('gig_dates'))return route.continue()
   const rows=['declined','cancelled'].flatMap(status=>[
    {fee:30.25,currency:'EUR',fee_base:null},{fee:50,currency:'USD',fee_base:0},{fee:100.50,currency:'SEK',fee_base:null}].map((money,i)=>({
    id:status+i,date:'2026-12-01',start_date:'2026-12-01',end_date:'2026-12-01',total_days:1,venue:'TEST venue',project_name:`TEST ${status} ${i}`,
    status,user_id:account.id,client:null,gig_type:{name:'Concert',vat_rate:0,color:null},position:null,gig_dates:[],...money})))
   await route.fulfill({json:rows})
  })
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/gigs',{waitUntil:'networkidle',timeout:60000})
   for(const status of ['Declined','Cancelled']){
    await page.getByRole('tab',{name:new RegExp(status)}).click()
    const panel=page.getByRole('tabpanel').filter({visible:true})
    await expect(panel).toContainText('30.25 EUR · 100.5 SEK')
    await expect(panel.getByText(`TEST ${status.toLowerCase()} 0`,{exact:true}).filter({visible:true})).toBeVisible()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await page.screenshot({path:`../amida/review/implementation-gig-list-${role}-${width}-${status}-20261204.png`})
    cases.push({role,width,status,separateCurrencyAndZero:true,noOverflow:true});console.log('PASS gig list',role,width,status)
   }
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-gig-list-currency-browser-20261204.json',JSON.stringify({localOnly:true,controlledGigResponses:true,realCalculationAndRendering:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
