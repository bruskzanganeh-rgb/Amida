import fs from 'node:fs'
import assert from 'node:assert/strict'
import {PDFDocument} from 'pdf-lib'
import {randomUUID,createHash} from 'node:crypto'
import {chromium} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'free'
 assert.ok(['free','pro','owner','member'].includes(role))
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
  const doc=await PDFDocument.create();doc.addPage().drawText('Synthetic lost-response test')
  const bytes=Buffer.from(await doc.save())
  for(const width of [390,1440]){
   const name=`TEST-lost-response-${randomUUID()}.pdf`
   let requests=0
   await page.route('**/api/import/batch',async route=>{
    requests++
    const response=await route.fetch();assert.equal(response.status(),200)
    const result=await response.json();assert.equal(result.summary.succeeded,1)
    if(requests===1) await route.abort('connectionreset')
    else await route.fulfill({response})
   })
   try{
    await page.setViewportSize({width,height:900})
    await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded'})
    await page.locator('input[type=file]').setInputFiles({name,mimeType:'application/pdf',buffer:bytes})
    await page.getByRole('button',{name:'Attach documents without analysis',exact:true}).click()
    await page.getByRole('button',{name:'Import files',exact:true}).click()
    await page.getByText('Not all files could be confirmed.',{exact:false}).waitFor()
    assert.equal(await page.getByText('Import complete',{exact:true}).count(),0)
    const rows=await client.from('company_documents').select('id').eq('file_name',name);assert.ifError(rows.error);assert.equal(rows.data?.length,1)
    assert.equal(requests,1)
    await page.getByRole('button',{name:'Import files',exact:true}).click()
    await page.getByText('Import complete',{exact:true}).waitFor()
    const afterRetry=await client.from('company_documents').select('id').eq('file_name',name);assert.ifError(afterRetry.error);assert.deepEqual(afterRetry.data,rows.data);assert.equal(requests,2)
    evidence.push({width,serverSavedOneFile:true,lostResponseWarning:true,noFalseCompletion:true,noAutomaticRetry:true,manualRetryReusesSavedItem:true})
    console.log('PASS',width,'saved but response lost; explicit warning')
   }finally{
    await page.unrouteAll({behavior:'wait'})
    const rows=await client.from('company_documents').select('id,file_path').eq('file_name',name);assert.ifError(rows.error)
    for(const row of rows.data||[]){assert.ifError((await client.storage.from('company-documents').remove([row.file_path])).error);assert.ifError((await client.from('company_documents').delete().eq('id',row.id)).error)}
   }
  }
  fs.writeFileSync('../amida/review/implementation-import-lost-response-20261205.json',JSON.stringify({scope:'Actual local batch save followed by deliberately dropped browser response. No AI. Manual retry returns the same saved document.',cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
