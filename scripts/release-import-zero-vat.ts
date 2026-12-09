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
  await page.route('**/api/import/analyze',route=>route.fulfill({json:{type:'expense',data:{date:'2026-12-01',supplier:'TEST zero VAT',subtotal:100,vatAmount:0,vatRate:0,total:100,currency:'SEK',category:'other'},confidence:0.98,suggestedFilename:'TEST Concert agreement.pdf'}}))
  let calls: string[][]=[]
  await page.route('**/api/import/batch',async route=>{
   const body=route.request().postData() || ''
   const match=body.match(/name="metadata"\r\n\r\n([^\r]+)/)
   assert.ok(match,'metadata present')
   const metadata=JSON.parse(match[1]) as {id:string;data:{vatRate:number;vatAmount:number;total:number}}[]
   assert.equal(metadata[0].data.vatRate,0)
   assert.equal(metadata[0].data.vatAmount,0)
   assert.equal(metadata[0].data.total,100)
   calls.push(metadata.map(m=>m.id))
   return route.fulfill({json:{results:metadata.map(m=>({fileId:m.id,success:true,type:'document',filename:'test.pdf'}))}})
  })
  for(const width of [390,1440]){
   calls=[]
   await page.setViewportSize({width,height:900})
   await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
   await page.locator('input[type=file]').setInputFiles(['one'].map(name=>({name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(128,32)])})))
   await page.getByRole('button',{name:'Amida Smart Import',exact:true}).click()
   await page.getByRole('button',{name:'Import files',exact:true}).waitFor()
   await page.getByRole('combobox').first().click()
   await page.getByRole('option',{name:'Invoice',exact:true}).click()
   await page.getByRole('combobox').first().click()
   await page.getByRole('option',{name:'Expense',exact:true}).click()
   await page.getByRole('button',{name:'Import files',exact:true}).click()
   await page.getByText('1 saved · 0 duplicates skipped · 0 failed',{exact:true}).waitFor()
   assert.equal(calls.length,1)
   evidence.push({width,zeroVatPreservedAcrossExpenseInvoiceExpense:true})
   console.log('PASS partial batch retry',width)
  }
  fs.writeFileSync(`../amida/review/implementation-import-zero-vat-${role}-20261204.json`,JSON.stringify({scope:'Controlled analysis and save responses; no actual file saved; unknown network outcomes remain D1',cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
