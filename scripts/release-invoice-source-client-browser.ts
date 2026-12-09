import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`);assert.match(company,/^[0-9a-f-]{36}$/)
 const newClient=randomUUID();const ids=Array.from({length:6},()=>randomUUID());const [clientId,typeId,a,b,receipt,zeroType]=ids
 const period="year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()))"
 const before=sql(`SELECT invoice_count FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const companyName=sql(`SELECT company_name FROM companies WHERE id='${company}'`);const browser=await chromium.launch({headless:true});const saved:string[]=[];const keys:string[]=[];const evidence=[]
 try{
 sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${clientId}','TEST receipt flow','${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${typeId}','TEST mixed VAT','TEST mixed VAT',25,'${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${zeroType}','TEST zero VAT','TEST zero VAT',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${a}','${clientId}','${typeId}','2026-12-01',100,'SEK','completed','TEST gig A','${account.id}','${company}'),('${b}','${clientId}','${typeId}','2026-12-02',200,'EUR','completed','TEST gig B','${account.id}','${company}'); INSERT INTO expenses(id,gig_id,supplier,amount,amount_base,currency,date,user_id,company_id) VALUES('${receipt}','${a}','TEST hotel receipt',30,330,'EUR','2026-12-01','${account.id}','${company}'); COMMIT;`)
 const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${newClient}','TEST new customer','${account.id}','${company}')`)
 let failRate=false
 const page=await context.newPage();
 await page.route('**/rest/v1/exchange_rates*',async route=>route.fulfill({status:200,contentType:'application/json',body:route.request().method()==='GET'?'null':'{}'}))
 await page.route('**/api/exchange-rate?*',async route=>route.fulfill({status:failRate?503:200,contentType:'application/json',body:JSON.stringify(failRate?{error:'TEST unavailable'}:{rate:11})}));page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.setDefaultTimeout(30000)
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
  await expect(page.getByRole('button').filter({has:page.getByText(companyName,{exact:true})})).toBeVisible({timeout:60000});await expect(page.locator('section').first()).toHaveCSS('opacity','1',{timeout:60000})
  await page.locator('a[href="/finance"]:visible').first().click();await page.waitForURL('**/finance',{timeout:60000,waitUntil:'domcontentloaded'})
  const pendingRows=page.getByRole('row').filter({hasText:'TEST receipt flow'});await expect(pendingRows).toHaveCount(2)
  await pendingRows.nth(0).getByRole('checkbox').check();await pendingRows.nth(1).getByRole('checkbox').check()
  await page.getByRole('button',{name:'Collective invoice (2 events)',exact:true}).click();const dialog=page.getByRole('dialog')
  await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveCount(2);await expect(dialog.getByRole('combobox',{name:'Customer',exact:true})).toBeEnabled()
  const change=async()=>{await dialog.getByRole('combobox',{name:'Customer',exact:true}).click();await page.getByRole('option',{name:'TEST new customer',exact:true}).click()}
  await change();await expect(page.getByRole('alertdialog')).toHaveCSS('opacity','1');await page.screenshot({path:`../amida/review/implementation-invoice-source-client-${role}-${width}-20261204.png`});await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveCount(2)
  await change();await page.getByRole('alertdialog').getByRole('button',{name:'Change customer',exact:true}).click()
  await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveCount(1);await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveValue('')
  await expect(dialog.getByText('TEST mixed VAT - TEST gig A',{exact:true})).toHaveCount(0);await expect(dialog.getByText('TEST mixed VAT - TEST gig B',{exact:true})).toHaveCount(0)
  await dialog.getByPlaceholder('Description',{exact:true}).fill('New customer work');await dialog.getByPlaceholder('Amount',{exact:true}).fill('120')
  await dialog.getByRole('combobox',{name:'Type 1',exact:true}).click();await page.getByRole('option',{name:'TEST mixed VAT (25%)',exact:true}).click()
  let release!:()=>void,started!:()=>void;const held=new Promise<void>(r=>release=r),arrived=new Promise<void>(r=>started=r)
  await page.route('**/rest/v1/rpc/create_invoice_with_lines',async route=>{started();await held;await route.continue()})
  const responsePromise=page.waitForResponse(r=>r.url().endsWith('/rpc/create_invoice_with_lines'))
  await dialog.getByRole('button',{name:'Create invoice',exact:true}).click();await arrived
  await expect(dialog.getByRole('button',{name:'Cancel',exact:true})).toBeDisabled();await page.keyboard.press('Escape');await expect(dialog).toBeVisible()
  await page.evaluate(()=>history.back());await expect(page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true})).toBeDisabled()
  await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();release()
  const response=await responsePromise;const payload=response.request().postDataJSON();keys.push(payload.p_request_id);assert.equal(response.ok(),true,await response.text());const id=await response.json();saved.push(id)
  assert.deepEqual(payload.p_gig_ids,[]);await expect(dialog).toHaveCount(0);await page.unroute('**/rest/v1/rpc/create_invoice_with_lines')
  assert.equal(sql(`SELECT count(*) FROM invoices WHERE id='${id}' AND client_id='${newClient}' AND total=150`),'1')
  assert.equal(sql(`SELECT count(*) FROM gigs WHERE id IN('${a}','${b}') AND client_id='${clientId}' AND status='completed'`),'2')
  assert.equal(sql(`SELECT count(*) FROM invoice_gigs WHERE invoice_id='${id}' AND gig_id IN('${a}','${b}')`),'0')
  evidence.push({role,width,cancelPreservesSourceRows:true,confirmedCustomerChangeDetachesSourceGigs:true,realSavedNewCustomerTotal:150,originalGigsUnchanged:true,saveBlocksCloseAndNavigationDiscard:true})
  fs.writeFileSync(`../amida/review/implementation-invoice-source-client-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence,controlledExchangeRate:true},null,2));console.log('PASS source client',role,width)
 }
 }finally{
  for(const id of saved)sql(`DELETE FROM invoices WHERE id='${id}'`)
  for(const key of keys)sql(`DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'`)
  sql(`DELETE FROM gigs WHERE client_id='${newClient}'; DELETE FROM clients WHERE id='${newClient}'; DELETE FROM expenses WHERE id='${receipt}'; DELETE FROM gigs WHERE id IN('${a}','${b}'); DELETE FROM gig_types WHERE id IN('${typeId}','${zeroType}'); DELETE FROM clients WHERE id='${clientId}'`)
  sql(before?`UPDATE usage_tracking SET invoice_count=${Number(before)} WHERE user_id='${account.id}' AND ${period}`:`DELETE FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
