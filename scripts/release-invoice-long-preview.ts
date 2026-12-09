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
   await page.goto(origin+'/finance',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'New invoice',exact:true}).click()
   const dialog=page.getByRole('dialog')
   await dialog.getByPlaceholder('Description',{exact:true}).fill('TEST concert fee')
   await dialog.getByPlaceholder('Amount',{exact:true}).fill('1234')
   for(let i=1;i<30;i++){
    await dialog.getByRole('button',{name:'Row',exact:true}).click()
    await dialog.getByPlaceholder('Description',{exact:true}).nth(i).fill(`TEST fee ${i}`)
    await dialog.getByPlaceholder('Amount',{exact:true}).nth(i).fill('10')
   }
   if(width<1024) await dialog.locator('summary').filter({hasText:'Preview'}).click()
   const preview=dialog.locator('[data-invoice-preview]:visible')
   await preview.getByText('TEST concert fee',{exact:true}).waitFor()
   assert.match(await preview.innerText(),/1[, .]524/)
   await preview.getByText('TEST fee 29',{exact:true}).waitFor()
   await page.waitForFunction(()=>{
    const p=[...document.querySelectorAll<HTMLElement>('[data-invoice-preview]')].find(e=>e.getBoundingClientRect().width>0)
    if(!p?.firstElementChild)return false
    const a=p.getBoundingClientRect(),b=p.firstElementChild.getBoundingClientRect()
    return a.height>600 && Math.abs(a.height-b.height)<2
   })
   const bounds=await preview.boundingBox()
   console.log('BOUNDS',bounds)
   await page.screenshot({path:`../amida/review/invoice-preview-diagnostic-${width}.png`})
   assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=width)
   const overflow=await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1)
   assert.equal(overflow,false)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-invoice-long-preview-${width}-20261204.png`})
   evidence.push({width,liveLineInPreview:true,amountInPreview:true,previewWithinViewport:true,dialogOverflow:false})
   await page.keyboard.press('Escape')
   console.log('PASS',width)

  }
  fs.writeFileSync('../amida/review/implementation-invoice-long-preview-20261204.json',JSON.stringify({scope:'Real create form with local account and edited line; no invoice saved, sent or PDF generated.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
