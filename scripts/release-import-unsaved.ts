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
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
   await page.locator('input[type=file]').setInputFiles({name:'test-agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   const response=page.waitForResponse(r=>r.url().endsWith('/api/import/analyze'))
   await page.getByRole('button',{name:'Amida Smart Import',exact:true}).click()
   assert.equal((await response).status(),200)
   const description=page.getByPlaceholder('Description',{exact:true})
   await description.waitFor()
   assert.equal(await description.inputValue(),'TEST Agreement read by analyzer')
   await description.fill('TEST Reviewed agreement')
   assert.equal(await description.inputValue(),'TEST Reviewed agreement')
   await page.getByRole('button',{name:'Start over',exact:true}).click()
   try { await page.getByRole('alertdialog').waitFor() } catch(error) { console.log('RESET STATE', (await page.locator('body').innerText()).slice(-1800)); throw error }
   await page.getByRole('button',{name:'Keep reviewing',exact:true}).click()
   assert.equal(await description.inputValue(),'TEST Reviewed agreement')
   const warning=page.waitForEvent('dialog')
   const reload=page.reload({waitUntil:'domcontentloaded'}).catch(()=>null)
   const dialog=await warning
   assert.equal(dialog.type(),'beforeunload')
   await dialog.dismiss()
   await reload
   assert.equal(await description.inputValue(),'TEST Reviewed agreement')
   await page.getByRole('button',{name:'Start over',exact:true}).click()
   await page.getByRole('button',{name:'Discard unsaved files',exact:true}).click()
   await description.waitFor({state:'hidden'})
   await page.waitForFunction(()=>{ const event=new Event('beforeunload',{cancelable:true}); window.dispatchEvent(event); return !event.defaultPrevented })
   evidence.push({width,resetRequiresConfirmation:true,keepPreservesReview:true,reloadCancelPreservesReview:true,discardReturnsToSelection:true})
   console.log('PASS unsaved import guard',width)

  }
  fs.writeFileSync('../amida/review/implementation-import-unsaved-20261204.json',JSON.stringify({scope:'Analysis response simulated; real UI import request/review. No file saved and no real AI call. D1 remains.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
