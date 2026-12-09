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
 const companyName=sql(`SELECT company_name FROM companies WHERE id='${company}'`);assert.ok(companyName)
 const activeClient=randomUUID(),activeName='TEST active '+activeClient.slice(0,8);const c=randomUUID(),g=randomUUID(),i=randomUUID(),name='TEST archive '+c.slice(0,8),drafts:string[]=[]
 const second=randomUUID()
 const number=Number(sql(`SELECT coalesce(max(invoice_number),0)+100 FROM invoices WHERE company_id='${company}'`))
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 const login=await auth.auth.signInWithPassword({email:account.email,password:account.password});if(login.error)throw new Error(`Local test sign-in: ${login.error.status} ${login.error.code} ${login.error.message}`)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
  sql(`INSERT INTO expenses(id,supplier,date,amount,amount_base,currency,category,user_id,company_id) VALUES('${i}','TEST bulk ${i}','2026-12-04',100,100,'SEK','other','${account.id}','${company}'),('${second}','TEST bulk ${second}','2026-12-04',100,100,'SEK','other','${account.id}','${company}')`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  let sendAttempts=0
  await page.route('**/api/invoices/send-email',async route=>{sendAttempts++;await route.abort()})
  for(const width of [390,1440]){
   sql(`UPDATE expenses SET sent_to_accountant_at=NULL WHERE id IN ('${i}','${second}')`)
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/expenses',{waitUntil:'networkidle',timeout:60000})
   const row=(n:number)=>{const label=page.getByText('TEST bulk '+(n===number?i:second),{exact:true}).filter({visible:true});return width<1024?label.locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]'):label.locator('xpath=ancestor::tr')}

   for(const n of [number,number+1])await row(n).getByRole('checkbox').check()
   await expect(page.getByText('2 selected',{exact:true})).toBeVisible()
   const mark=async()=>{await page.locator('button[aria-haspopup="menu"]').filter({hasText:'Sent to accountant'}).click();await page.getByRole('menuitem',{name:'Mark as sent to accountant',exact:true}).click()}
   const pattern='**/rest/v1/expenses*'
   await page.route(pattern,async route=>{
    if(route.request().method()!=='PATCH')return route.continue()
    const url=new URL(route.request().url());assert.ok(url.searchParams.get('id')?.includes(i));assert.ok(url.searchParams.get('id')?.includes(second))
    url.searchParams.set('id','eq.'+i)
    const response=await route.fetch({url:url.toString()});assert.equal(response.ok(),true)
    await route.fulfill({response})
   })
   await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/expenses')),mark()])
   await expect(page.getByText('Not all changes could be confirmed. Your selection is kept. Please try again.',{exact:true}).first()).toBeVisible()
   await expect(page.getByText('2 selected',{exact:true})).toBeVisible()
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE id IN ('${i}','${second}') AND sent_to_accountant_at IS NOT NULL`),'1')
   for(const n of [number,number+1])await expect(row(n).getByRole('checkbox')).toBeChecked()
   await page.screenshot({path:`../amida/review/implementation-expense-bulk-partial-${role}-${width}-20261204.png`})
   await page.unroute(pattern)
   const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/expenses')),mark()])
   assert.equal(res.ok(),true,await res.text());assert.equal((await res.json()).length,2)
   await expect(page.getByText('2 selected',{exact:true})).toHaveCount(0)
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE id IN ('${i}','${second}') AND sent_to_accountant_at IS NOT NULL`),'2')
   for(const n of [number,number+1])await expect(row(n).getByRole('checkbox')).not.toBeChecked()
   evidence.push({role,width,actualPartialWrite:true,errorInsteadOfSuccess:true,selectionRetained:true,retryConfirmsBoth:true,selectionClearedOnlyAfterSuccess:true})
   console.log('PASS expense bulk',role,width)
  }
  assert.equal(sendAttempts,0)
  fs.writeFileSync(`../amida/review/implementation-expense-bulk-${role}-20261204.json`,JSON.stringify({localOnly:true,noMailSent:true,cases:evidence},null,2))
 }finally{
  sql(`DELETE FROM expenses WHERE id IN ('${i}','${second}')`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
