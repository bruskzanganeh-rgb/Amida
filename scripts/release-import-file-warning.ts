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
  let serviceRequests=0
  page.on('request',r=>{if(r.url().includes('/api/import/'))serviceRequests++})
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents?tab=import',{waitUntil:'domcontentloaded',timeout:60000})
   await page.locator('input[type=file]').setInputFiles([
    {name:'Valid agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 test')},
    {name:'Oversized agreement.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(10*1024*1024+1)},
    {name:'Empty receipt.png',mimeType:'image/png',buffer:Buffer.alloc(0)}
   ])
   const warning=page.getByText('Not selected: Oversized agreement.pdf, Empty receipt.png. Use non-empty PDF or image files up to 10MB each.',{exact:true})
   await warning.waitFor()
   await page.getByText('Valid agreement.pdf',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Amida Smart Import',exact:true}).isEnabled(),true)
   assert.equal(serviceRequests,0)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await warning.scrollIntoViewIfNeeded()
   await page.screenshot({animations:'disabled',path:`../amida/review/import-file-warning-${width}-20261205.png`})
   evidence.push({width,rejectedNamesVisible:true,validFileRetained:true,noServiceRequest:true,noHorizontalOverflow:true})
   console.log('PASS',width)
  }
  fs.writeFileSync('../amida/review/implementation-import-file-warning-20261205.json',JSON.stringify({scope:'Actual file selection UI, no AI or save calls.',cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
