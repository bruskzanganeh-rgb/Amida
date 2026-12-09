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
   await page.getByRole('button',{name:'Delete my account',exact:true}).click()
   const dialog=page.getByRole('alertdialog'),button=dialog.getByRole('button',{name:'Delete my account',exact:true})
   await expect(button).toBeDisabled();await dialog.locator('#delete-confirm').fill('DELETE')
   let calls=0,mode='delayed',release!:()=>void
   let gate=new Promise<void>(resolve=>{release=resolve})
   await page.route('**/api/account',async route=>{
    assert.equal(route.request().method(),'DELETE');calls++
    if(mode==='delayed')await gate
    if(mode==='abort')return route.abort('failed')
    return route.fulfill({status:mode==='failure'?500:200,contentType:mode==='html'?'text/html':'application/json',body:mode==='html'?'<html>login</html>':'null'})
   })
   await button.click();await expect(button).toBeDisabled();await expect(dialog.getByRole('button',{name:'Cancel',exact:true})).toBeDisabled()
   await page.keyboard.press('Escape');await expect(dialog).toBeVisible();assert.equal(calls,1)
   release();await expect(button).toBeEnabled()
   for(const nextMode of ['failure','html','abort']){mode=nextMode;await button.click();await expect(button).toBeEnabled()}
   await expect(page.getByText('Account deletion could not be confirmed. Check your account status before trying again, or contact support.',{exact:true}).first()).toBeVisible()
   await expect(dialog.locator('#delete-confirm')).toHaveValue('DELETE');assert.equal(calls,4)
   assert.ok(page.url().includes('/settings'))
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toHaveCount(0)
   await page.unroute('**/api/account')
   evidence.push({role,width,confirmationRequired:true,unconfirmedSuccessAndHTTPHTMLNetworkFailureRetainDialog:true,pendingCancelAndDuplicateBlocked:true,retryEnabled:true,noActualDeleteRequest:true})
   console.log('PASS account deletion UI guards',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-account-deletion-guards-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
