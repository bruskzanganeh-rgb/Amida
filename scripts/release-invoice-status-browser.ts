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
 const number=Number(sql(`SELECT coalesce(max(invoice_number),0)+100 FROM invoices WHERE company_id='${company}'`))
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 const login=await auth.auth.signInWithPassword({email:account.email,password:account.password});if(login.error)throw new Error(`Local test sign-in: ${login.error.status} ${login.error.code} ${login.error.message}`)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${c}','${name}','${account.id}','${company}'),('${activeClient}','${activeName}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${g}','TEST archive type',25,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id) VALUES('${g}','${c}','${g}','2026-12-10',100,'accepted','${account.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id) VALUES('${i}','${c}',${number},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}'); COMMIT;`)
  sql(`UPDATE clients SET email='release-recipient@amida.example' WHERE id='${c}'`)
  sql(`INSERT INTO invoice_gigs(invoice_id,gig_id) VALUES('${i}','${g}')`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  let sendAttempts=0
  await page.route('**/api/invoices/send-email',async route=>{sendAttempts++;await route.abort()})
  for(const width of [390,1440]){
   sql(`UPDATE invoices SET status='draft',paid_date=NULL,sent_to_accountant_at=NULL WHERE id='${i}'; UPDATE gigs SET status='invoiced' WHERE id='${g}'`)
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
   const label=page.locator('span:visible,td:visible').filter({hasText:new RegExp(`^#${number}$`)})
   await expect(label).toHaveCount(1)
   const row=width<1024?label.locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]'):label.locator('xpath=ancestor::tr')
   const menu=async(name:string)=>{await row.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitem',{name,exact:true}).click()}
   for(const action of ['Mark as sent to accountant','Mark as sent']){
    const pattern='**/rest/v1/invoices*'
    const blocked=(route:any)=>route.request().method()==='PATCH'?route.fulfill({status:200,contentType:'application/json',body:'null'}):route.continue()
    await page.route(pattern,blocked)
    const failure=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/invoices'))
    await menu(action);await failure
    await expect(page.locator('[data-sonner-toast][data-type="error"]').first()).toBeVisible()
    assert.equal(sql(`SELECT status||':'||(sent_to_accountant_at IS NULL)::text FROM invoices WHERE id='${i}'`),'draft:true')
    await page.unroute(pattern,blocked)
    const success=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/invoices'))
    await menu(action);const res=await success;assert.equal(res.ok(),true,await res.text())
    if(action.includes('accountant')){
     await expect.poll(()=>sql(`SELECT sent_to_accountant_at IS NOT NULL FROM invoices WHERE id='${i}'`)).toBe('t')
     await menu('Undo sent to accountant')
     await expect.poll(()=>sql(`SELECT sent_to_accountant_at IS NULL FROM invoices WHERE id='${i}'`)).toBe('t')
    }else await expect.poll(()=>sql(`SELECT status FROM invoices WHERE id='${i}'`)).toBe('sent')
   }
   const paidPattern='**/rest/v1/rpc/mark_invoice_paid'
   await page.route(paidPattern,route=>route.fulfill({status:200,contentType:'application/json',body:'null'}))
   const pay=async()=>{await row.getByTitle('Mark paid',{exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Mark paid',exact:true}).click();await expect(page.getByRole('alertdialog')).toHaveCount(0)}
   const failure=page.waitForResponse(r=>r.url().endsWith('/rpc/mark_invoice_paid'));await pay();await failure
   await expect(page.getByText('Could not update status',{exact:true}).first()).toBeVisible()
   assert.equal(sql(`SELECT status FROM invoices WHERE id='${i}'`),'sent');assert.equal(sql(`SELECT status FROM gigs WHERE id='${g}'`),'invoiced')
   await page.unroute(paidPattern)
   const [res]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/rpc/mark_invoice_paid')),pay()])
   assert.equal(res.ok(),true,await res.text());assert.equal(await res.json(),i)
   await expect.poll(()=>sql(`SELECT status FROM invoices WHERE id='${i}'`)).toBe('paid')
   assert.equal(sql(`SELECT status FROM gigs WHERE id='${g}'`),'paid')
   await expect(row.getByTitle('Mark paid',{exact:true})).toHaveCount(0)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/implementation-invoice-status-${role}-${width}-20261204.png`})
   evidence.push({role,width,emptyWriteShowsError:true,accountantMarkAndUndoPersist:true,markSentPersists:true,emptyPaidResponseDoesNotChangeState:true,realPaidUpdatesInvoiceAndGig:true,noHorizontalOverflow:true})
   console.log('PASS invoice status',role,width)
  }
  assert.equal(sendAttempts,0)
  fs.writeFileSync(`../amida/review/implementation-invoice-status-${role}-20261204.json`,JSON.stringify({localOnly:true,noMailSent:true,cases:evidence},null,2))
 }finally{
  sql(`DELETE FROM invoices WHERE id='${i}'; DELETE FROM gigs WHERE id='${g}'; DELETE FROM gig_types WHERE id='${g}'; DELETE FROM clients WHERE id IN ('${c}','${activeClient}')`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
