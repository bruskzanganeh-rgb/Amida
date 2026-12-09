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
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${c}','${name}','${account.id}','${company}'),('${activeClient}','${activeName}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${g}','TEST archive type',25,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id) VALUES('${g}','${c}','${g}','2026-12-10',100,'accepted','${account.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id) VALUES('${i}','${c}',${number},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}'); COMMIT;`)
  sql(`UPDATE clients SET email='release-recipient@amida.example' WHERE id='${c}'`)
  sql(`INSERT INTO invoice_gigs(invoice_id,gig_id) VALUES('${i}','${g}')`)
  sql(`INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id) VALUES('${second}','${c}',${number+1},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}')`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  let sendAttempts=0
  await page.route('**/api/invoices/send-email',async route=>{sendAttempts++;await route.abort()})
  for(const width of [390,1440]){
   sql(`UPDATE invoices SET sent_to_accountant_at=NULL WHERE id IN ('${i}','${second}')`)
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
   const row=(n:number)=>{const label=page.locator('span:visible,td:visible').filter({hasText:new RegExp(`^#${n}$`)});return width<1024?label.locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]'):label.locator('xpath=ancestor::tr')}
   for(const n of [number,number+1])await row(n).getByRole('checkbox').check()
   await expect(page.getByText('2 selected',{exact:true})).toBeVisible()
   const mark=async()=>{await page.locator('button[aria-haspopup="menu"]').filter({hasText:'Sent to accountant'}).click();await page.getByRole('menuitem',{name:'Mark as sent to accountant',exact:true}).click()}
   const pattern='**/rest/v1/invoices*'
   await page.route(pattern,async route=>{
    if(route.request().method()!=='PATCH')return route.continue()
    const url=new URL(route.request().url());assert.ok(url.searchParams.get('id')?.includes(i));assert.ok(url.searchParams.get('id')?.includes(second))
    url.searchParams.set('id','eq.'+i)
    const response=await route.fetch({url:url.toString()});assert.equal(response.ok(),true)
    await route.fulfill({response})
   })
   await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/invoices')),mark()])
   await expect(page.getByText('Not all changes could be confirmed. Your selection is kept. Please try again.',{exact:true}).first()).toBeVisible()
   await expect(page.getByText('2 selected',{exact:true})).toBeVisible()
   assert.equal(sql(`SELECT count(*) FROM invoices WHERE id IN ('${i}','${second}') AND sent_to_accountant_at IS NOT NULL`),'1')
   for(const n of [number,number+1])await expect(row(n).getByRole('checkbox')).toBeChecked()
   await page.screenshot({path:`../amida/review/implementation-invoice-bulk-partial-${role}-${width}-20261204.png`})
   await page.unroute(pattern)
   const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/invoices')),mark()])
   assert.equal(res.ok(),true,await res.text());assert.equal((await res.json()).length,2)
   await expect(page.getByText('2 selected',{exact:true})).toHaveCount(0)
   assert.equal(sql(`SELECT count(*) FROM invoices WHERE id IN ('${i}','${second}') AND sent_to_accountant_at IS NOT NULL`),'2')
   for(const n of [number,number+1])await expect(row(n).getByRole('checkbox')).not.toBeChecked()
   evidence.push({role,width,actualPartialWrite:true,errorInsteadOfSuccess:true,selectionRetained:true,retryConfirmsBoth:true,selectionClearedOnlyAfterSuccess:true})
   console.log('PASS bulk status',role,width)
  }
  assert.equal(sendAttempts,0)
  fs.writeFileSync(`../amida/review/implementation-invoice-bulk-${role}-20261204.json`,JSON.stringify({localOnly:true,noMailSent:true,cases:evidence},null,2))
 }finally{
  sql(`DELETE FROM invoices WHERE id IN ('${i}','${second}'); DELETE FROM gigs WHERE id='${g}'; DELETE FROM gig_types WHERE id='${g}'; DELETE FROM clients WHERE id IN ('${c}','${activeClient}')`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
