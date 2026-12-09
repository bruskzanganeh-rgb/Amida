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
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   console.log('OPEN',width)
   await page.goto(origin+'/dashboard',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
   await page.locator('#receipt-file').setInputFiles({name:'local-review.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   await page.getByRole('button',{name:'Manual entry',exact:true}).click()
   const dialog=page.getByRole('dialog')
   await dialog.getByText('Paid with your own money and to be reimbursed by the business',{exact:true}).waitFor()
   await page.locator('#supplier').fill('TEST retry supplier')
   await page.locator('#amount').fill('120')
   const requests:string[]=[]
   await page.route('**/api/expenses/create-with-receipt',async route=>{
    const request=route.request()
    const body=request.postDataBuffer()!
    const form=await new Response(new Uint8Array(body),{headers:{'content-type':request.headers()['content-type']}}).formData()
    requests.push(String(form.get('request_id')))
    assert.equal(form.get('supplier'),'TEST retry supplier')
    assert.equal(form.get('amount'),'120')
    assert.ok(form.get('file'))
    await route.fulfill({status:requests.length===1?503:200,contentType:'application/json',body:JSON.stringify(requests.length===1?{error:'Temporary save failure. Please retry.'}:{success:true,expense:{id:'test-retry'}})})
   })
   const save=dialog.getByRole('button',{name:'Save expense',exact:true})
   await save.click()
   await dialog.getByText('Temporary save failure. Please retry.',{exact:true}).waitFor()
   assert.equal(await page.locator('#supplier').inputValue(),'TEST retry supplier')
   assert.equal(await page.locator('#amount').inputValue(),'120')
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-receipt-retry-${role}-${width}-20261204.png`})
   await save.click()
   await dialog.waitFor({state:'hidden'})
   assert.equal(requests.length,2)
   assert.match(requests[0],/^[0-9a-f-]{36}$/)
   assert.equal(requests[0],requests[1])
   await page.unroute('**/api/expenses/create-with-receipt')
   evidence.push({role,width,fieldsAndFilePreserved:true,stableRequestIdentity:true,explicitSuccessCloses:true})
   console.log('PASS',role,width)


  }
  fs.writeFileSync(`../amida/review/implementation-receipt-retry-${role}-20261204.json`,JSON.stringify({scope:'Browser retry check with intercepted save responses; no actual file upload, scan or DB write. Not D1.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
