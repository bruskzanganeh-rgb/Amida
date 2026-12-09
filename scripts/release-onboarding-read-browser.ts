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
  for(const width of [390,1440]) for(const table of ['company_settings','instrument_categories','user_categories']) {
   await page.setViewportSize({width,height:900})
   await context.addCookies([{name:'NEXT_LOCALE',value:'en',url:'http://127.0.0.1:3102'}])
   let fail=true
   const pattern=`**/rest/v1/${table}?*`
   await page.route(pattern,async route=>{
    if(fail) await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({message:'TEST read failure'})})
    else await route.continue()
   })
   await page.goto('http://127.0.0.1:3102/onboarding',{waitUntil:'networkidle',timeout:60000})
   await expect(page.getByRole('alert').filter({hasText:'Your setup details could not be loaded'})).toBeVisible()
   await expect(page.getByRole('button',{name:'Next',exact:true})).toHaveCount(0)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/onboarding-read-error-${width}-${table}.png`,animations:'disabled'})
   fail=false
   await page.getByRole('button',{name:'Try again',exact:true}).click()
   await expect(page.getByRole('button',{name:'Next',exact:true})).toBeVisible()
   await expect(page.getByRole('alert').filter({hasText:'Your setup details could not be loaded'})).toHaveCount(0)
   await page.unroute(pattern)
   evidence.push({role,width,table,errorVisible:true,noEditingBeforeConfirmedLoad:true,retryRestoresForm:true,noHorizontalOverflow:true})
   console.log('PASS onboarding read recovery',width,table)
  }
  fs.writeFileSync(`../amida/review/implementation-onboarding-read-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
