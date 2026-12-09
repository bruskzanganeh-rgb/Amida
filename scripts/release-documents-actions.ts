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
  page.setDefaultTimeout(20000)
  await page.route('**/rest/v1/company_documents*',route=>route.fulfill({json:[{id:'test-one',file_name:'Document test.pdf',file_path:'test.pdf',file_size:1024,document_date:'2026-12-01',category:'contract',description:'Controlled failure fixture'}]}))
  await page.route('**/storage/v1/object/sign/**',route=>route.fulfill({status:503,json:{message:'Controlled storage failure'}}))
  const evidence=[]
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto(origin+'/documents',{waitUntil:'domcontentloaded',timeout:60000})
   const title=page.getByText('Document test.pdf',{exact:true}).filter({visible:true})
   try { await title.waitFor() } catch (error) { console.log('READY FAILURE',page.url(),(await page.locator('body').innerText()).slice(0,1200)); throw error }
   const popupPromise=page.waitForEvent('popup')
   await title.click()
   const popup=await popupPromise
   await page.getByText('Could not open preview',{exact:true}).waitFor()
   if (!popup.isClosed()) await popup.waitForEvent('close')
   assert.ok(popup.isClosed())
   await page.getByRole('button',{name:'Download',exact:true}).filter({visible:true}).click()
   await page.getByText('Could not download',{exact:true}).waitFor()
   evidence.push({width,previewErrorVisible:true,failedPreviewClosed:true,downloadErrorVisible:true})
   console.log('PASS document action failures',width)
  }
  fs.writeFileSync('../amida/review/implementation-documents-actions-20261204.json',JSON.stringify({localOnly:true,controlledStorageFailure:true,actualFileOperationsTested:false,cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
