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
  for(const [name,width,height] of [['mobile',390,844],['desktop',1440,1000]] as const){
   let fail=true
   const uploads:string[]=[]
   const ids:string[]=[]
   let savedId:string|null=null
   await page.route('**/api/gigs/scan-schedule',r=>r.fulfill({json:{dates:{'2026-12-11':[]},projectName:`TEST file retry ${name}`,venue:'TEST Hall'}}))
   await page.route('**/storage/v1/object/gig-attachments/**',async r=>{
    const path=new URL(r.request().url()).pathname
    uploads.push(path.includes('one.pdf')?'one.pdf':'two.pdf')
    if(fail && path.includes('one.pdf')) return r.fulfill({status:503,json:{message:'Injected upload outage'}})
    return r.fulfill({status:200,json:{Key:path}})
   })
   await page.route('**/rest/v1/gig_attachments?*',async r=>{
    if(r.request().method()==='POST') return r.fulfill({status:201,json:{...r.request().postDataJSON(),id:'55555555-0000-0000-0000-000000000001'}})
    return r.continue()
   })
   page.on('response',async r=>{
    if(r.url().includes('/rpc/save_gig_with_dates') && r.ok()) ids.push(await r.json())
   })
   try{
    await page.setViewportSize({width,height})
    await page.goto(origin+'/dashboard',{waitUntil:'networkidle'})
    const draft=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft') && r.request().method()==='POST')
    await page.getByRole('button',{name:'New event',exact:true}).click()
    savedId=(await (await draft).json()).id
    const dialog=page.getByRole('dialog')
    await dialog.locator('input[type="file"][accept*=".png"]').setInputFiles([
     {name:'one.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 test one')},
     {name:'two.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 test two')},
    ])
    await page.getByLabel('Venue for all dates').waitFor({state:'visible'})
    await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[placeholder="e.g. Concert Hall"]')?.value==='TEST Hall')
    if(width<1024) await dialog.getByRole('button',{name:'Next',exact:true}).click()
    await dialog.getByTestId('gig-type-select').click()
    await page.getByRole('option').first().click()
    await dialog.getByRole('button',{name:'Create event',exact:true}).click()
    const pending=dialog.getByRole('alert')
    await pending.waitFor({state:'visible'})
    assert.match(await pending.innerText(),/one.pdf/)
    assert.ok(!(await pending.innerText()).includes('two.pdf'))
    await page.screenshot({path:`../amida/review/implementation-file-retry-${name}-20261204.png`})
    assert.deepEqual(uploads,['one.pdf','two.pdf'])
    fail=false
    await dialog.getByRole('button',{name:'Save & retry files',exact:true}).click()
    await dialog.waitFor({state:'hidden'})
    assert.deepEqual(uploads,['one.pdf','two.pdf','one.pdf'])
    assert.equal(ids.length,2)
    assert.ok(ids.every(id=>id===savedId),'Retry must reuse the persisted gig')
    const record=await client.from('gigs').select('id,status').eq('id',savedId!).single()
    assert.ifError(record.error)
    assert.notEqual(record.data.status,'draft')
    evidence.push({name,passed:true,sameGigId:true,successfulFileNotRetried:true})
    console.log('PASS',name,'failure shown; only failed file retried; same real gig ID')
   }finally{
    if(savedId) assert.ifError((await client.from('gigs').delete().eq('id',savedId)).error)
    await page.unrouteAll({behavior:'wait'})
    page.removeAllListeners('response')
   }
  }
  fs.writeFileSync('../amida/review/implementation-file-retry-browser-20261204.json',JSON.stringify({localOnly:true,scope:'Controlled UI failure test. AI scan and storage/metadata replies stubbed; actual gig RPC and database reads real. Not D1 service validation.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
