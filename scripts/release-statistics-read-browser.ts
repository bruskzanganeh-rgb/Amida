import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:25000})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const role of ['free','owner','member']){
  const jar=new Map<string,string>(),account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage()
  try{for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   for(const target of ['statistics','chart','years']){
    const pattern='**/rest/v1/**'
    await page.route(pattern,route=>{
     const url=new URL(route.request().url()),select=url.searchParams.get('select')||'',table=url.pathname.split('/').pop()
     const match=target==='statistics'?table==='gigs'&&select.includes('position:positions'):target==='chart'?table==='gigs'&&select.startsWith('date,')&&select.includes('fee_base'):table==='gig_dates'&&select.includes('gig:gigs!inner')
     return match?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'TEST statistics unavailable'})}):route.continue()
    })
    await page.goto('http://127.0.0.1:3102/finance?tab=analytics',{waitUntil:'domcontentloaded',timeout:60000})
    const alert=page.getByRole('alert').filter({hasText:target==='statistics'?'Could not load statistics. Try again.':'Could not load the chart. Try again.'})
    await expect(alert).toBeVisible({timeout:60000})
    await expect(page.getByRole('button',{name:'Worked',exact:true})).toHaveCount(0)
    if(target==='statistics')await expect(page.getByText('Completed revenue',{exact:true})).toHaveCount(0)
    await alert.screenshot({path:`../amida/review/statistics-read-error-${role}-${target}-${width}.png`})
    await page.unroute(pattern)
    await alert.getByRole('button',{name:'Try again',exact:true}).click()
    await expect(page.getByRole('button',{name:'Worked',exact:true})).toBeVisible({timeout:60000})
    await expect(alert).toHaveCount(0)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    cases.push({role,width,target,errorExplicit:true,noMisleadingChart:true,retryRecovered:true,noHorizontalOverflow:true})
    console.log('PASS statistics read',role,width,target)
   }
   await page.screenshot({path:`../amida/review/statistics-read-recovered-${role}-${width}.png`,fullPage:true})
  }}finally{await context.close();await auth.auth.signOut({scope:'local'})}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-statistics-read-browser-20261204.json',JSON.stringify({localOnly:true,readOnly:true,controlledReadFailuresWithRealRecovery:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
