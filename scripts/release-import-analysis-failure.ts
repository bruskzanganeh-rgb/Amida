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
  page.setDefaultTimeout(30000)
  const evidence=[]
  let batchRequests=0
  page.on('request',r=>{if(r.url().endsWith('/api/import/batch'))batchRequests++})
  for(const [width,height] of [[390,844],[1440,1000]]){for(const failure of ['503','disconnect']){
   await page.route('**/api/import/analyze',route=>failure==='503'?route.fulfill({status:503,json:{error:'Temporary analysis outage'}}):route.abort('connectionreset'))
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
   await page.locator('input[type=file]').setInputFiles({name:'TEST-failed-analysis.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 test')})
   await page.getByRole('button',{name:'Amida Smart Import',exact:true}).click()
   await page.getByText('Could not analyze:',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Import files',exact:true}).isDisabled(),true)
   assert.equal(await page.getByRole('button',{name:'Start over',exact:true}).isEnabled(),true)
   assert.equal(await page.getByText('Import complete',{exact:true}).count(),0)
   assert.equal(batchRequests,0)
   evidence.push({width,failure,errorVisible:true,noSaveRequest:true,noFalseCompletion:true,startOverAvailable:true})
   console.log('PASS',width,failure)
   await page.unrouteAll({behavior:'wait'})
  }}
  fs.writeFileSync('../amida/review/implementation-import-analysis-failure-20261205.json',JSON.stringify({scope:'Injected analysis 503/connection failure; actual UI and no batch save requests. No real AI call or file saved.',cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
