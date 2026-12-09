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
   await page.goto('http://127.0.0.1:3102/settings?tab=account',{waitUntil:'networkidle',timeout:60000})
   const save=page.getByRole('button',{name:'Change password',exact:true})
   await expect(save).toBeDisabled()
   await page.locator('#newPassword').fill('TEST-only-never-sent-42')
   await page.locator('#confirmPassword').fill('different')
   await expect(save).toBeDisabled()
   await expect(page.getByText('Passwords do not match',{exact:true})).toBeVisible()
   await page.locator('#confirmPassword').fill('TEST-only-never-sent-42')
   let calls=0
   await page.route('**/auth/v1/user',route=>{
    if(route.request().method()==='PUT'){calls++;return route.fulfill({status:422,contentType:'application/json',body:JSON.stringify({message:'TEST rejected password',code:'validation_failed'})})}
    return route.continue()
   })
   await save.click()
   await expect(page.getByText('Could not change password',{exact:true})).toBeVisible()
   await expect(save).toBeEnabled()
   await expect(page.locator('#newPassword')).toHaveValue('TEST-only-never-sent-42')
   assert.equal(calls,1)
   await page.unroute('**/auth/v1/user')
   await page.route('**/auth/v1/user',route=>route.request().method()==='PUT'?route.fulfill({status:200,contentType:'application/json',body:'null'}):route.continue())
   await save.click();await expect(save).toBeEnabled()
   await expect(page.locator('#newPassword')).toHaveValue('TEST-only-never-sent-42')
   await expect(page.getByText('Password changed',{exact:true})).toHaveCount(0)
   await page.unroute('**/auth/v1/user')
   await page.locator('#newPassword').fill('');await page.locator('#confirmPassword').fill('')
   evidence.push({role,width,emptyAndMismatchDisabled:true,rejectionRetainsFields:true,emptySuccessRejected:true,buttonReleased:true,noRealPasswordWrite:true})
   console.log('PASS password UI guards',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-password-guards-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
