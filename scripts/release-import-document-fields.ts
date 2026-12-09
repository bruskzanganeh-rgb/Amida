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
  let analysisRequests=0
  await page.route('**/api/import/analyze',route=>{analysisRequests++;return route.fulfill({status:500,json:{error:'Manual flow must not analyze'}})})
  let submitted: {documentDate:string;filename:string} | null = null
  await page.route('**/api/import/batch',route=>{
   const body=route.request().postData() || ''
   const match=body.match(/name="metadata"\r\n\r\n([^\r]+)/)
   assert.ok(match)
   const metadata=JSON.parse(match[1])
   assert.equal(metadata[0].data.documentDate,'2026-12-03')
   assert.equal(metadata[0].suggestedFilename,'Reviewed agreement.pdf')
   assert.ok(body.includes('filename="Reviewed agreement.pdf"'))
   submitted={documentDate:metadata[0].data.documentDate,filename:metadata[0].suggestedFilename}
   return route.fulfill({json:{results:[{fileId:metadata[0].id,success:true,type:'document',filename:'Reviewed agreement.pdf'}]}})
  })
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
   await page.locator('input[type=file]').setInputFiles({name:'test-agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   await page.getByRole('button',{name:'Attach documents without analysis',exact:true}).click()
   await page.getByText('Manual · not analyzed',{exact:true}).waitFor()
   const description=page.getByPlaceholder('Description',{exact:true})
   await description.waitFor()
   assert.equal(await description.inputValue(),'')
   await description.fill('TEST Reviewed agreement')
   await page.getByLabel('Document date',{exact:true}).fill('2026-12-03')
   await page.getByLabel('File name',{exact:true}).fill('Reviewed agreement.pdf')
   await page.getByRole('button',{name:'Start over',exact:true}).click()
   await page.getByRole('button',{name:'Keep reviewing',exact:true}).click()
   assert.equal(await page.getByLabel('Document date',{exact:true}).inputValue(),'2026-12-03')
   assert.equal(await page.getByLabel('File name',{exact:true}).inputValue(),'Reviewed agreement.pdf')
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-import-document-fields-${width}-20261204.png`})
   submitted=null
   await page.getByRole('button',{name:'Import files',exact:true}).click()
   await page.getByRole('button',{name:'Import files',exact:true}).waitFor({state:'hidden'})
   assert.ok(submitted)
   assert.equal(analysisRequests,0)
   evidence.push({width,editedDateAndNameSent:true,cancelResetPreservesFields:true,noAnalysisRequest:true})
   console.log('PASS document metadata review and submission',width)

  }
  fs.writeFileSync('../amida/review/implementation-import-document-fields-20261204.json',JSON.stringify({scope:'Analysis response simulated; real UI import request/review. Save response simulated; submitted metadata and multipart filename checked. No file saved and no real AI call. D1 remains.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
