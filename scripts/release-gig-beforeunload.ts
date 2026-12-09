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
  page.on('response', r=>{if(r.url().includes('/api/gigs/draft')) console.log('DRAFT',r.request().method(),r.status())})
  const evidence=[]
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/dashboard',{waitUntil:'networkidle',timeout:60000})
   console.log('OPEN',width)
   const created=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft')&&r.request().method()==='POST')
   await page.getByRole('button',{name:'New event',exact:true}).click()
   const response=await created; assert.equal(response.status(),200)
   const id=(await response.json()).id
   console.log('DRAFT CREATED',width)
   try{
    const field=page.getByLabel('Venue for all dates')
    await field.fill('TEST text only unsaved')
    await page.keyboard.press('Escape')
    await page.getByRole('alertdialog').waitFor()
    await page.getByRole('button',{name:'Keep editing',exact:true}).click()
    await page.getByRole('alertdialog').waitFor({state:'hidden'})
    assert.equal(await field.inputValue(),'TEST text only unsaved')
    console.log('ESCAPE PASSED',width)
    const beforeUnload=page.waitForEvent('dialog')
    const navigation=page.reload({waitUntil:'domcontentloaded',timeout:15000}).catch(e=>String(e.message))
    const prompt=await beforeUnload
    assert.equal(prompt.type(),'beforeunload')
    await prompt.dismiss()
    console.log('RELOAD CANCELLED',width)
    await navigation
    assert.equal(await field.inputValue(),'TEST text only unsaved')
    const {data,error}=await client.from('gigs').select('id').eq('id',id).single()
    assert.ifError(error); assert.equal(data.id,id,'Cancelled navigation must not delete draft')
    const deleted=page.waitForResponse(r=>r.url().includes('/api/gigs/draft?id=')&&r.request().method()==='DELETE')
    await page.keyboard.press('Escape')
    await page.getByRole('button',{name:'Discard changes',exact:true}).click()
    assert.equal((await deleted).status(),200)
    evidence.push({width,textOnlyEscape:true,cancelReloadPreservesTextAndDraft:true,explicitDiscardDeletes:true})
    console.log('PASS',width,'text-only dirty, real beforeunload cancel, draft retained, explicit discard')
   }finally{await client.from('gigs').delete().eq('id',id)}
  }
  fs.writeFileSync('../amida/review/implementation-gig-beforeunload-20261204.json',JSON.stringify({localOnly:true,role,cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
