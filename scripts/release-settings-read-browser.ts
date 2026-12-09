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
   for(const table of ['company_settings','companies']){
    const pattern=`**/rest/v1/${table}?*`
    await page.route(pattern,route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'TEST read unavailable'})}))
    await page.goto('http://127.0.0.1:3102/settings?tab=company',{waitUntil:'domcontentloaded',timeout:60000})
    await expect(page.getByRole('alert').getByText('Could not load your settings. Try again.',{exact:true})).toBeVisible()
    await expect(page.locator('#full_name')).toHaveCount(0)
    await page.unroute(pattern)
    await page.getByRole('alert').getByRole('button',{name:'Try again',exact:true}).click()
    await expect(page.locator('#full_name')).toBeVisible()
    await expect(page.locator('#company_name')).not.toHaveValue('')
    evidence.push({role,width,table,errorVisible:true,noEmptyEditableForm:true,retryRestoresSettings:true})
    console.log('PASS settings read recovery',role,width,table)
   }
  }
  fs.writeFileSync(`../amida/review/implementation-settings-read-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
