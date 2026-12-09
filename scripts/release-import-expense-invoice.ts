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
  const kind=process.argv.includes('--invoice')?'invoice':'expense'
  const data=kind==='expense'?{date:'2026-12-01',supplier:'TEST Music Shop',subtotal:100,vatRate:25,vatAmount:25,total:125,currency:'EUR',category:'other'}:{invoiceNumber:123,clientName:'TEST Concert Client',invoiceDate:'2026-12-01',dueDate:'2026-12-31',subtotal:100,vatRate:25,vatAmount:25,total:125}
  await page.route('**/api/import/analyze',route=>route.fulfill({json:{type:kind,data,confidence:0.98,suggestedFilename:'TEST Import.pdf'}}))
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
   await page.locator('input[type=file]').setInputFiles({name:'test-agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   const response=page.waitForResponse(r=>r.url().endsWith('/api/import/analyze'))
   await page.getByRole('button',{name:'Amida Smart Import',exact:true}).click()
   assert.equal((await response).status(),200)
   const input=page.getByPlaceholder(kind==='expense'?'Supplier':'Customer',{exact:true})
   await input.waitFor()
   await input.fill('TEST Reviewed party')
   assert.equal(await input.inputValue(),'TEST Reviewed party')
   if(kind==='expense') await page.getByRole('button',{name:/Show VAT details/i}).click()
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-import-${kind}-${width}-20261204.png`})
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
   const clippedFields=await page.locator('input, [role=combobox]').evaluateAll(elements=>elements.filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.left<0||r.right>innerWidth)}).length)
   assert.equal(clippedFields,0,'All fields fit horizontally')
   evidence.push({clippedFields,width,analysisEntryPresent:true,editableAnalyzedParty:true,horizontalOverflow:overflow})
   console.log('PASS',width,'analysis -> editable review; overflow',overflow)
  }
  fs.writeFileSync(`../amida/review/implementation-import-${kind}-20261204.json`,JSON.stringify({scope:'Analysis response simulated; real UI import request/review. No file saved and no real AI call. D1 remains.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
