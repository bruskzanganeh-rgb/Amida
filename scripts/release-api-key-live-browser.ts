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
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`)
 const base=sql(`SELECT base_currency FROM companies WHERE id='${company}'`);assert.equal(base,'SEK')
 const companyName=sql(`SELECT company_name FROM companies WHERE id='${company}'`)
 const id=randomUUID(),supplier='TEST edit '+id.slice(0,8),jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 const keyName='TEST lifecycle '+id
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   const pattern='**/rest/v1/api_keys*'
   await page.route(pattern,route=>route.request().method()==='GET'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'TEST read unavailable'})}):route.continue())
   await page.goto('http://127.0.0.1:3102/settings?tab=api',{waitUntil:'networkidle',timeout:60000})
   await expect(page.getByRole('alert').filter({hasText:'Could not load API keys.'})).toBeVisible()
   await expect(page.getByText('No API keys yet.',{exact:true})).toHaveCount(0)
   await page.unroute(pattern);await page.getByRole('button',{name:'Try again',exact:true}).click()
   await expect(page.getByRole('alert').filter({hasText:'Could not load API keys.'})).toHaveCount(0)
   await page.getByRole('button',{name:'New Key',exact:true}).click()
   let dialog=page.getByRole('dialog');await dialog.locator('#key-name').fill(keyName);await dialog.getByRole('checkbox',{name:'Read Gigs',exact:true}).check()
   await dialog.getByRole('button',{name:'Create Key',exact:true}).click()
   await expect(page.getByRole('heading',{name:'API Key Created',exact:true})).toBeVisible()
   const secret=(await page.getByRole('dialog').locator('code').first().textContent())!.trim();assert.ok(/^ak_[a-f0-9]{64}$/.test(secret),'Generated key has expected format')
   assert.equal(sql(`SELECT count(*) FROM api_keys WHERE name='${keyName}' AND user_id='${account.id}'`),'1')
   const allowed=await context.request.get('http://127.0.0.1:3102/api/v1/gigs',{headers:{Authorization:'Bearer '+secret}});assert.equal(allowed.status(),200,'Read gigs with newly created key')
   const denied=await context.request.get('http://127.0.0.1:3102/api/v1/invoices',{headers:{Authorization:'Bearer '+secret}});assert.equal(denied.status(),403,'Key without invoice scope denied')
   await page.getByRole('button',{name:"I've Saved It",exact:true}).click()
   await page.getByText(keyName,{exact:true}).locator('xpath=ancestor::div[contains(@class,"border")][1]').getByRole('button',{name:'Delete API key',exact:true}).click()
   await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(sql(`SELECT count(*) FROM api_keys WHERE name='${keyName}'`),'1')
   await page.getByText(keyName,{exact:true}).locator('xpath=ancestor::div[contains(@class,"border")][1]').getByRole('button',{name:'Delete API key',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Delete',exact:true}).click()
   await expect(page.getByText(keyName,{exact:true})).toHaveCount(0);assert.equal(sql(`SELECT count(*) FROM api_keys WHERE name='${keyName}'`),'0')
   const revoked=await context.request.get('http://127.0.0.1:3102/api/v1/gigs',{headers:{Authorization:'Bearer '+secret}});assert.equal(revoked.status(),401,'Deleted key rejected')
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/implementation-api-key-live-${role}-${width}-20261204.png`})
   evidence.push({role,width,readFailureNotEmpty:true,retryRecovers:true,uiCreatesOwnKey:true,allowedScopeWorks:true,missingScopeDenied:true,cancelPreserves:true,uiRevocationImmediatelyDenies:true,noSecretRecorded:true,noPageOverflow:true})
   console.log('PASS API key lifecycle',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-api-key-live-${role}-20261204.json`,JSON.stringify({localOnly:true,testKeysDeleted:true,cases:evidence},null,2))
 }finally{sql(`DELETE FROM api_keys WHERE name='${keyName}' AND user_id='${account.id}'`);await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
