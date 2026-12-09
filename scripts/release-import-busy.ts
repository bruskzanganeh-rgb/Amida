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
  await page.route('**/api/import/analyze',route=>route.fulfill({json:{type:'document',data:{category:'contract',description:'TEST Agreement read by analyzer',documentDate:'2026-12-01'},confidence:0.98,suggestedFilename:'TEST Concert agreement.pdf'}}))
  let releaseBatch: (()=>void) | undefined
  let batchStarted=false
  await page.route('**/api/import/batch',async route=>{
   batchStarted=true
   await new Promise<void>(resolve=>{releaseBatch=resolve})
   await route.fulfill({status:503,json:{error:'TEST import retryable failure'}})
  })
  for(const [width,height] of (process.argv.includes('--desktop')?[[1440,1000]]:[[390,844],[1440,1000]])){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents',{waitUntil:'domcontentloaded',timeout:60000})
   await page.getByText('Total documents',{exact:true}).waitFor()
   await page.getByRole('tab',{name:'Import',exact:true}).click()
   await page.waitForURL('**/documents?tab=import',{waitUntil:'domcontentloaded'})
   await page.locator('input[type=file]').setInputFiles({name:'test-agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   const response=page.waitForResponse(r=>r.url().endsWith('/api/import/analyze'))
   await page.getByRole('button',{name:'Amida Smart Import',exact:true}).click()
   assert.equal((await response).status(),200)
   const description=page.getByPlaceholder('Description',{exact:true})
   await description.waitFor()
   assert.equal(await description.inputValue(),'TEST Agreement read by analyzer')
   await description.fill('TEST Reviewed agreement')
   assert.equal(await description.inputValue(),'TEST Reviewed agreement')
   batchStarted=false
   await page.getByRole('button',{name:'Import files',exact:true}).click()
   while(!batchStarted) await new Promise(resolve=>setTimeout(resolve,25))
   await page.getByRole('tab',{name:'Export',exact:true}).click()
   await page.getByRole('alertdialog').waitFor()
   assert.equal(await page.getByRole('button',{name:'Discard unsaved files',exact:true}).isDisabled(),true)
   await page.getByText('Import is still running. Wait until it finishes before leaving, so you can see which files were saved.',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Keep reviewing',exact:true}).click()
   assert.ok(page.url().includes('tab=import'))
   releaseBatch?.()
   await page.getByText('TEST import retryable failure',{exact:true}).waitFor()
   await page.getByRole('tab',{name:'Export',exact:true}).click()
   assert.equal(await page.getByRole('button',{name:'Discard unsaved files',exact:true}).isEnabled(),true)
   await page.getByRole('button',{name:'Discard unsaved files',exact:true}).click()
   await page.waitForURL('**/documents?tab=export',{waitUntil:'domcontentloaded'})
   evidence.push({width,busyPreventsDiscard:true,failedRequestUnlocksChoice:true})
   console.log('PASS busy import navigation',width)

  }
  fs.writeFileSync('../amida/review/implementation-import-busy-20261204.json',JSON.stringify({scope:'Analysis response simulated; real UI import request/review. No file saved and no real AI call. D1 remains.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
