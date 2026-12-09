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
   const picture=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=80;canvas.height=320
    return canvas.toDataURL('image/png').split(',')[1]
   })
   const photo={name:'receipt.png',mimeType:'image/png',buffer:Buffer.from(picture,'base64')}
   const picker=page.locator('#receipt-file')
   await picker.setInputFiles(photo)
   const image=page.getByRole('dialog').locator('img[src^="blob:"]')
   await expect(image).toBeVisible()
   await page.getByRole('button',{name:'Remove',exact:true}).click()
   assert.equal(await picker.inputValue(),'')
   await picker.setInputFiles(photo)
   await expect(image).toBeVisible()
   await page.getByRole('button',{name:'Manual entry',exact:true}).click()
   await expect(image).toBeVisible()
   assert.equal(await image.evaluate(el=>getComputedStyle(el).objectFit),'contain')
   await page.keyboard.press('Escape')
   await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click()
   await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
   await page.locator('#receipt-file').setInputFiles({name:'local-review.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   await page.getByRole('button',{name:'Manual entry',exact:true}).click()
   const dialog=page.getByRole('dialog')
   await dialog.getByText('Paid with your own money and to be reimbursed by the business',{exact:true}).waitFor()
   for(const key of ['Tab','Shift+Tab'])for(let i=0;i<18;i++){await page.keyboard.press(key);assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true,'Focus must stay in receipt dialog')}
   assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false)
   if(width<768){
    const controls=await dialog.locator('[data-slot="input"],[data-slot="select-trigger"],[data-slot="button"],[data-slot="dialog-close"],[role="combobox"]').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0).map(r=>r.height))
    assert.ok(controls.length>5&&controls.every(h=>h>=44),`Mobile controls too small: ${controls}`)
    const fonts=await dialog.locator('[data-slot="input"]').evaluateAll(nodes=>nodes.map(n=>parseFloat(getComputedStyle(n).fontSize)))
    assert.ok(fonts.every(f=>f>=16),'Readable inputs')
    const bounds=await dialog.boundingBox();assert.ok(bounds&&bounds.y>=0&&bounds.y+bounds.height<=height,'Dialog fits viewport')
   }
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-receipt-touch-${role}-${width}-20261205.png`})
   evidence.push({width,correctReimbursementLabel:true,sameImageReselected:true,fullImageInReview:true})
   await page.locator('#supplier').fill('TEST unsaved supplier')
   await page.keyboard.press('Escape')
   await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click()
   await dialog.getByText('Paid with your own money and to be reimbursed by the business',{exact:true}).waitFor()
   assert.equal(await page.locator('#supplier').inputValue(),'TEST unsaved supplier')
   let unloadSeen=false
   page.once('dialog',async d=>{assert.equal(d.type(),'beforeunload');unloadSeen=true;await d.dismiss()})
   await page.reload({waitUntil:'domcontentloaded',timeout:10000}).catch(e=>{if(!unloadSeen)throw e})
   assert.ok(unloadSeen)
   assert.equal(await page.locator('#supplier').inputValue(),'TEST unsaved supplier')
   await page.keyboard.press('Escape')
   await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click()
   await dialog.waitFor({state:'hidden'})
   await expect(page.getByRole('button',{name:'Scan receipt',exact:true})).toBeFocused()
   console.log('PASS',width)
   evidence[evidence.length-1] = {...evidence[evidence.length-1], closeConfirmationPreservesReview: true, explicitDiscardCloses: true, reloadCancelPreservesFields: true} as typeof evidence[number]

  }
  fs.writeFileSync(`../amida/review/implementation-receipt-touch-${role}-20261205.json`,JSON.stringify({scope:'Manual form label check; local file selected but not scanned, uploaded or saved. Not D1.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
