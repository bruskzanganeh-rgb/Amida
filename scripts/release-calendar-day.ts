import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'free'
 assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true})
 try{
  const context=await browser.newContext({reducedMotion:"reduce"})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  const page=await context.newPage()
  const evidence=[]
  await page.route('**/rest/v1/gigs*',async route=>{
   if(route.request().method()!=='GET') return route.continue()
   const response=await route.fetch(); const rows=await response.json()
   if(!Array.isArray(rows)||!rows.length) return route.fulfill({response})
   const seed=rows.find((x:any)=>x.project_name==='TEST Business member gig') || rows[0]
   const fixtures=Array.from({length:5},(_,i)=>({...seed,id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,project_name:`TEST Calendar day ${String(i+1).padStart(3,'0')}`,date:'2026-12-20',start_date:'2026-12-20',status:'accepted',gig_dates:[{date:'2026-12-20',venue:'TEST Hall',sessions:[{start:'19:30',end:'21:30'}]}]}))
   await route.fulfill({response,json:fixtures})
  })
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/calendar',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:/^\+2 more$/i}).click()
   const dialog=page.getByRole('dialog')
   await dialog.getByText('TEST Calendar day 005',{exact:true}).waitFor()
   assert.equal(await dialog.getByRole('button').filter({hasText:'TEST Calendar day'}).count(),5)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-calendar-day-${width}-20261204.png`})
   await dialog.getByRole('button').filter({hasText:'TEST Calendar day 005'}).click()
   await dialog.waitFor({state:'hidden'})
   await page.getByText('TEST Calendar day 005',{exact:true}).filter({visible:true}).waitFor()
   evidence.push({width,allFiveVisible:true,fifthOpensDetails:true})
   console.log('PASS',width,'all five day entries and fifth detail accessible')
  }
  fs.writeFileSync('../amida/review/implementation-calendar-day-20261204.json',JSON.stringify({scope:'Read-response fixtures; real UI. No database changes.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
