import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'owner'
 assert.ok(['owner','member'].includes(role))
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
   await page.goto(origin+'/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
   await page.getByText('Users belonging to your company',{exact:true}).waitFor()
   let blocked=0
   await page.route('**/rest/v1/**',async route=>{
    if(route.request().method()==='PATCH'){blocked++;await route.fulfill({status:200,contentType:'application/json',body:'null'})}
    else await route.continue()
   })
   const switches=page.getByRole('switch')
   const initialVisibility=await switches.nth(0).getAttribute('aria-checked')
   await switches.nth(0).click()
   await page.getByText('Could not update visibility',{exact:true}).waitFor()
   assert.equal(await switches.nth(0).getAttribute('aria-checked'),initialVisibility)
   const initialFilter=await switches.nth(1).getAttribute('aria-checked')
   await switches.nth(1).click()
   await page.getByText('Could not save your view. Please try again.',{exact:true}).waitFor()
   assert.equal(await switches.nth(1).getAttribute('aria-checked'),initialFilter)
   await page.getByRole('button',{name:'Edit',exact:true}).first().click()
   await page.getByPlaceholder('First and last name',{exact:true}).fill('TEST failed name')
   await page.getByRole('button',{name:'Save',exact:true}).click()
   await page.getByText('Could not save. Please try again.',{exact:true}).waitFor()
   await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.getAttribute('aria-label')==='Save')?.disabled)
   assert.equal(await page.getByPlaceholder('First and last name',{exact:true}).inputValue(),'TEST failed name')
   await page.getByPlaceholder('First and last name',{exact:true}).press('Escape')
   await page.getByRole('button',{name:'Remove member',exact:true}).click()
   await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click()
   await page.getByText('Could not remove member',{exact:true}).waitFor()
   await page.getByText('release-member@amida.example',{exact:true}).waitFor()
   assert.equal(blocked,4)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-team-empty-write-${width}-20261204.png`})
   evidence.push({width,emptyWriteIsError:true,visibilityUnchanged:true,personalFilterRestored:true,nameInputRetained:true,saveButtonReleased:true,memberNotRemoved:true,actualMutations:0})
   await page.unroute('**/rest/v1/**')
   console.log('PASS',width)


  }
  fs.writeFileSync(`../amida/review/implementation-team-empty-write-20261204.json`,JSON.stringify({scope:'Local owner UI with intercepted empty PATCH responses. No actual writes; verifies visibility and personal preference do not falsely succeed.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
