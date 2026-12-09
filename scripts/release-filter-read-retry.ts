import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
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
   let fail=true
   let failedReads=0
   await page.route('**/rest/v1/company_settings?*',async route=>{
    if(fail && new URL(route.request().url()).searchParams.get('select')==='show_only_my_data'){failedReads++;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Test unavailable'})})}
    else await route.continue()
   })
   await page.goto(origin+'/settings?tab=team',{waitUntil:'networkidle',timeout:60000})
   const alert=page.getByRole('alert').filter({hasText:'Could not load your personal filter.'})
   await alert.waitFor()
   assert.ok(failedReads>0)
   assert.equal(await page.getByRole('switch',{name:'Show only my events',exact:true}).isDisabled(),true)
   assert.equal(await page.getByText('Business plan required',{exact:true}).count(),0)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-filter-read-error-${role}-${width}-20261204.png`})
   fail=false
   await alert.getByRole('button',{name:'Try again',exact:true}).click()
   await alert.waitFor({state:'hidden'})
   await page.getByText('Users belonging to your company',{exact:true}).waitFor()
   await expect(page.getByRole('switch',{name:'Show only my events',exact:true})).toBeEnabled()
   assert.equal(await page.getByText('Business plan required',{exact:true}).count(),0)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-filter-read-recovered-${role}-${width}-20261204.png`})
   evidence.push({role,width,readFailureVisible:true,noFalseUpgradePrompt:true,retryUnlocksFilter:true})
   await page.unroute('**/rest/v1/company_settings?*')
   console.log('PASS',role,width)


  }
  fs.writeFileSync(`../amida/review/implementation-filter-read-retry-${role}-20261204.json`,JSON.stringify({scope:'Local authenticated team page; intercepted member read failure then real successful read. No mutation. Account switching remains separate.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
