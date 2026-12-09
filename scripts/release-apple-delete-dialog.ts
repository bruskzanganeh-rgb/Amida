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
  await page.route('**/api/subscription',async route=>{
   const response=await route.fetch();const body=await response.json()
   await route.fulfill({response,json:{...body,subscription:{...body.subscription,payment_provider:'apple'}}})
  })
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/settings?tab=account',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'Delete my account',exact:true}).click()
   const dialog=page.getByRole('alertdialog');await expect(dialog).toBeVisible()
   await expect(dialog.getByText('Deleting your Amida account does not cancel your Apple subscription.',{exact:false})).toBeVisible()
   const link=dialog.getByRole('link',{name:'Manage Apple subscription'})
   await expect(link).toHaveAttribute('href','https://apps.apple.com/account/subscriptions/')
   await dialog.locator('#delete-confirm').fill('DELETE')
   const action=dialog.getByRole('button',{name:'Delete my account',exact:true})
   await expect(action).toBeDisabled()
   await dialog.getByRole('checkbox').check();await expect(action).toBeEnabled()
   await dialog.getByRole('checkbox').uncheck();await expect(action).toBeDisabled()
   const bounds=await dialog.boundingBox();assert.ok(bounds&&bounds.x>=15&&bounds.x+bounds.width<=width-15)
   assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),'No horizontal overflow')
   await page.screenshot({path:`../amida/review/apple-delete-dialog-${width}-20261205.png`,animations:'disabled'})
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   await page.getByRole('button',{name:'Delete my account',exact:true}).click()
   await expect(page.getByRole('alertdialog').getByRole('checkbox')).not.toBeChecked()
   await expect(page.locator('#delete-confirm')).toHaveValue('')
   await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click()
   evidence.push({width,ackRequired:true,resetOnClose:true,noOverflow:true,noDeletionSubmitted:true})
  }
  fs.writeFileSync('../amida/review/implementation-apple-delete-dialog-20261205.json',JSON.stringify({localOnly:true,subscriptionReadResponseMocked:true,cases:evidence},null,2))
 }finally{await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
