import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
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
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   console.log('OPEN',width)
   await page.goto(origin+'/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
   await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
   await page.getByRole('dialog').evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})))})
   const chooserButton=page.getByRole('button',{name:'Choose a file or photo',exact:true})
   await chooserButton.focus()
   await expect(chooserButton).toBeFocused()
   for(const key of ['Enter','Space']){
    await chooserButton.focus()
    console.log('PICKER',role,width,key)
    const opened=page.waitForEvent('filechooser',{timeout:10000})
    await page.keyboard.press(key)
    const chooser=await opened
    assert.equal(await chooser.element().getAttribute('id'),'receipt-file')
    await chooser.setFiles([])
   }
   assert.equal(await page.getByRole('dialog').evaluate(el=>el.scrollWidth>el.clientWidth+1),false)
   const overlays=await page.locator('[data-slot="dialog-overlay"]').count()
   const dialogs=await page.getByRole('dialog').count()
   assert.equal(overlays,1,'One overlay only')
   assert.equal(dialogs,1,'One dialog only')
   console.log('LAYERS',overlays,dialogs)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-receipt-picker-${role}-${width}-20261205.png`})
   evidence.push({width,keyboardEnterAndSpaceOpenRealFileChooser:true,noOverflow:true})
   await page.keyboard.press('Escape')
   console.log('PASS',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-receipt-picker-${role}-20261205.json`,JSON.stringify({scope:'Actual file chooser opens via keyboard; no files uploaded. Physical camera not tested.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
