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
   const fixtures=Array.from({length:80},(_,i)=>({...seed,id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,project_name:`TEST Long list ${String(i+1).padStart(3,'0')}`,date:'2026-12-20',start_date:'2026-12-20',status:'accepted'}))
   await route.fulfill({response,json:fixtures})
  })
  await page.setViewportSize({width:1440,height:1000})
  await page.goto(origin+'/gigs',{waitUntil:'domcontentloaded',timeout:60000})
  await page.getByText('TEST Long list 001',{exact:true}).filter({visible:true}).waitFor()
  const scroller=page.locator('div.overflow-auto').filter({has:page.locator('table')}).filter({visible:true}).first()
  const dimensions=await scroller.evaluate(el=>({height:el.clientHeight,content:el.scrollHeight}))
  assert.ok(dimensions.content>dimensions.height,'Long list must have scrolling')
  await scroller.evaluate(el=>el.scrollTop=el.scrollHeight)
  await page.getByText('TEST Long list 080',{exact:true}).filter({visible:true}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await page.screenshot({path:'../amida/review/implementation-gig-long-list-20261204.png'})
  evidence.push({width:1440,rows:80,firstAndLastReachable:true,dimensions})
  fs.writeFileSync('../amida/review/implementation-gig-long-list-20261204.json',JSON.stringify({scope:'Read-response fixture only; no database mutations. Real UI virtualization and scrolling.',cases:evidence},null,2))
  console.log('PASS 80 rows: first and last reachable, bounded scroll, no page overflow')
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
