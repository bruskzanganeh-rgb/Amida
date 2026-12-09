import fs from 'node:fs'
import sharp from 'sharp'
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
  const doc=await PDFDocument.create();doc.addPage().drawText('PERFORMANCE AGREEMENT - SYNTHETIC TEST ONLY\nAgreement date: 2026-12-05\nMusician: Example Musician\nVenue: Example Concert Hall\nPerformance date: 2026-12-20\nThis agreement confirms a concert performance. This is a contract, not an invoice or receipt.\nNo payment is requested. All names and details are fictional.',{size:12,x:30,y:750})
  const imageMode=process.argv.includes('--image')
  const image=await sharp(Buffer.from(`<svg width="1200" height="700" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g fill="black" font-family="Arial" font-size="30"><text x="50" y="70">PERFORMANCE AGREEMENT - SYNTHETIC TEST</text><text x="50" y="140">Agreement date: 2026-12-05</text><text x="50" y="210">Musician: Example Musician</text><text x="50" y="280">Venue: Example Concert Hall</text><text x="50" y="350">Performance date: 2026-12-20</text><text x="50" y="420">This contract confirms a concert performance.</text><text x="50" y="490">No payment requested. Not an invoice or receipt.</text><text x="50" y="560">All names and details are fictional.</text></g></svg>`)).png().toBuffer()
  const files=imageMode?[{ext:'png',mime:'image/png',bytes:image}]:[{ext:'pdf',mime:'application/pdf',bytes:Buffer.from(await doc.save())}]

  let analysisRequests=0
  page.on('request',r=>{if(r.url().endsWith('/api/import/analyze'))analysisRequests++})
  for(const [width,height] of [imageMode?[1440,1000]:[390,844]]){for(const file of files.slice(0,1)){
   const bytes=file.bytes
   const name=`TEST-browser-document-${randomUUID()}.${file.ext}`
   try{
    await page.setViewportSize({width,height})
    await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
    await page.locator('input[type=file]').setInputFiles({name,mimeType:file.mime,buffer:bytes})
    const analysisResponse=page.waitForResponse(r=>r.url().endsWith('/api/import/analyze'),{timeout:120000})
    await page.getByRole('button',{name:'Amida Smart Import',exact:true}).click()
    const analysis=await analysisResponse;assert.equal(analysis.status(),200)
    const analyzed=await analysis.json();assert.equal(analyzed.type,'document');assert.equal(analyzed.data.category,'contract');assert.match(analyzed.suggestedFilename,new RegExp('\\.'+file.ext+'$','i'))
    assert.match(await page.locator('input[id^=document-name-]').inputValue(),new RegExp('\\.'+file.ext+'$','i'))
    await page.locator('input[id^=document-name-]').fill(name.slice(0,-file.ext.length-1))
    await page.getByPlaceholder('Description',{exact:true}).fill('Reviewed browser test')
    const response=page.waitForResponse(r=>r.url().endsWith('/api/import/batch'))
    await page.getByRole('button',{name:/^Import .*file/}).click()
    const result=await (await response).json();assert.equal(result.summary.succeeded,1)
    await page.goto(origin+'/documents',{waitUntil:'domcontentloaded'})
    await page.reload({waitUntil:'domcontentloaded'})
    const title=page.getByText(name,{exact:true}).filter({visible:true});await title.waitFor()
    const previewRequest=context.waitForEvent('request',{predicate:r=>r.url().includes('/storage/v1/object/sign/') && r.method()==='GET'})
    const popupPromise=page.waitForEvent('popup')
    await title.click()
    const popup=await popupPromise
    const previewUrl=(await previewRequest).url()
    const previewResponse=await context.request.get(previewUrl);assert.equal(previewResponse.status(),200)
    assert.equal(createHash('sha256').update(await previewResponse.body()).digest('hex'),createHash('sha256').update(bytes).digest('hex'))
    if(file.ext==='png') await popup.waitForFunction(()=>{const img=document.querySelector('img');return !!img?.complete && img.naturalWidth>0})
    await popup.close()
    const row=width<768?title.locator('xpath=ancestor::article'):title.locator('xpath=ancestor::tr')
    const download=page.waitForEvent('download')
    await row.getByRole('button',{name:'Download',exact:true}).click()
    const downloaded=await download;const path=await downloaded.path();assert.ok(path)
    assert.equal(createHash('sha256').update(fs.readFileSync(path)).digest('hex'),createHash('sha256').update(bytes).digest('hex'))
    await page.screenshot({animations:'disabled',path:`../amida/review/document-ai-browser-${role}-${width}-${file.ext}-20261205.png`})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    evidence.push({role,width,type:file.ext,imageRendered:file.ext==='png',selectedReviewedSavedReloadedDownloaded:true,previewMatchesOriginal:true,noHorizontalOverflow:true})
    console.log('PASS',role,width,file.ext)
   }finally{
    const rows=await client.from('company_documents').select('id,file_path').eq('file_name',name);assert.ifError(rows.error)
    for(const row of rows.data||[]){assert.ifError((await client.storage.from('company-documents').remove([row.file_path])).error);const deleted=await client.from('company_documents').delete().eq('id',row.id).select('id');assert.ifError(deleted.error);assert.equal(deleted.data?.length,1)}
   }
  }
  }
  assert.equal(analysisRequests,1)
  fs.writeFileSync(`../amida/review/implementation-document-ai-browser-${role}-${imageMode?"png":"pdf"}-20261205.json`,JSON.stringify({scope:'Real AI analysis of one synthetic PDF contract; actual browser review/save/reload/download against local services. No customer data. PDF viewer rendering remains separate.',cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
