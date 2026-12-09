import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:20000})
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/setup-member',{waitUntil:'networkidle',timeout:60000})
   let mode='null',passwordCalls=0,setupCalls=0
   await page.route('**/auth/v1/user',route=>{
    if(route.request().method()!=='PUT')return route.continue()
    passwordCalls++
    return route.fulfill({status:200,contentType:'application/json',body:mode==='null'?'null':JSON.stringify({id:account.id,email:account.email})})
   })
   await page.locator('#password').fill('TEST-only-never-sent-42');await page.locator('#confirmPassword').fill('TEST-only-never-sent-42')
   await page.getByRole('button',{name:'Set password',exact:true}).click()
   await expect(page.getByText('Could not confirm the password change. Please try again.',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Set password',exact:true})).toBeEnabled();await expect(page.locator('#password')).toHaveValue('TEST-only-never-sent-42')
   mode='confirmed';await page.getByRole('button',{name:'Set password',exact:true}).click()
   await expect(page.locator('#fullName')).toBeVisible()
   await page.locator('#fullName').fill('TEST member draft');await page.locator('#phone').fill('123')
   await page.route('**/api/auth/setup-member',route=>{setupCalls++;return mode==='network'?route.abort('failed'):route.fulfill({status:200,contentType:'application/json',body:'null'})})
   const complete=page.getByRole('button',{name:'Complete setup',exact:true})
   await complete.click();await expect(page.getByText('Could not confirm that your details were saved. Your entries are still here; please try again.',{exact:true})).toBeVisible();await expect(complete).toBeEnabled()
   mode='network';await complete.click();await expect(complete).toBeEnabled()
   await expect(page.locator('#fullName')).toHaveValue('TEST member draft');await expect(page.locator('#phone')).toHaveValue('123')
   assert.equal(passwordCalls,2);assert.equal(setupCalls,2)
   assert.ok(page.url().includes('/setup-member'));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/member-setup-retry-${width}.png`,animations:'disabled'})
   await page.unroute('**/auth/v1/user');await page.unroute('**/api/auth/setup-member')
   evidence.push({role,width,unconfirmedPasswordStaysOnStep:true,confirmedIdentityAdvances:true,setupNullAndNetworkFailureRetainEntries:true,retryEnabled:true,noActualWrites:true})
   console.log('PASS member setup retries',width)
  }
  fs.writeFileSync(`../amida/review/implementation-member-setup-ui-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
