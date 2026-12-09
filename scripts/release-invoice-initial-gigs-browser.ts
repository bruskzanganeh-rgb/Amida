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
 const ids=Array.from({length:6},()=>randomUUID());const [clientId,typeId,a,b,receipt,zeroType]=ids
 const period="year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()))"
 const before=sql(`SELECT invoice_count FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true});const saved:string[]=[];const keys:string[]=[];const evidence=[]
 try{
 sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${clientId}','TEST receipt flow','${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${typeId}','TEST mixed VAT','TEST mixed VAT',25,'${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${zeroType}','TEST zero VAT','TEST zero VAT',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${a}','${clientId}','${typeId}','2026-12-01',100,'SEK','completed','TEST gig A','${account.id}','${company}'),('${b}','${clientId}','${typeId}','2026-12-02',200,'EUR','completed','TEST gig B','${account.id}','${company}'); INSERT INTO expenses(id,gig_id,supplier,amount,amount_base,currency,date,user_id,company_id) VALUES('${receipt}','${a}','TEST hotel receipt',30,330,'EUR','2026-12-01','${account.id}','${company}'); COMMIT;`)
 const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 let failRate=true
 const page=await context.newPage();
 await page.route('**/rest/v1/exchange_rates*',async route=>route.fulfill({status:200,contentType:'application/json',body:route.request().method()==='GET'?'null':'{}'}))
 await page.route('**/api/exchange-rate?*',async route=>route.fulfill({status:failRate?503:200,contentType:'application/json',body:JSON.stringify(failRate?{error:'TEST unavailable'}:{rate:11})}));page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.setDefaultTimeout(10000)
 for(const width of [390,1440]){
  sql(`UPDATE gigs SET status='completed' WHERE id IN('${a}','${b}')`)
  await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
  failRate=true
  const pendingRows=page.getByRole('row').filter({hasText:'TEST receipt flow'})
  await expect(pendingRows).toHaveCount(2)
  await pendingRows.nth(0).getByRole('checkbox').check()
  await pendingRows.nth(1).getByRole('checkbox').check()
  await page.getByRole('button',{name:'Collective invoice (2 events)',exact:true}).click()
  const dialog=page.getByRole('dialog')
  await expect(dialog.getByRole('alert')).toContainText('These gigs could not be converted')
  await expect(dialog.getByPlaceholder('Amount',{exact:true})).toBeDisabled()
  assert.equal(sql(`SELECT count(*) FROM invoices WHERE client_id='${clientId}'`),'0')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button',{name:'New invoice',exact:true}).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByPlaceholder('Amount',{exact:true})).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await pendingRows.nth(0).getByRole('checkbox').check()
  await pendingRows.nth(1).getByRole('checkbox').check()
  await page.getByRole('button',{name:'Collective invoice (2 events)',exact:true}).click()
  await expect(dialog.getByRole('alert')).toContainText('These gigs could not be converted')
  failRate=false
  await dialog.getByRole('button',{name:'Retry',exact:true}).click()
  await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveCount(2)
  assert.deepEqual((await dialog.getByPlaceholder('Amount',{exact:true}).evaluateAll(es=>es.map(e=>(e as HTMLInputElement).value))).sort(),['100','2200'])
  await expect(dialog.getByRole('combobox',{name:'Currency',exact:true})).toContainText('SEK')
  const gigB=dialog.getByText('TEST mixed VAT - TEST gig B',{exact:true})
  await gigB.click()
  await expect(dialog.getByPlaceholder('Description',{exact:true})).toHaveCount(1)
  await dialog.getByPlaceholder('Description',{exact:true}).first().fill('TEST edited gig A')
  await dialog.locator(`[id="expense-${receipt}"]`).check()
  await expect(dialog.getByPlaceholder('Amount',{exact:true}).nth(1)).toHaveValue('330')
  await dialog.getByRole('button',{name:'Row',exact:true}).click()
  await dialog.getByPlaceholder('Description',{exact:true}).last().fill('TEST manual row');await dialog.getByPlaceholder('Amount',{exact:true}).last().fill('50')
  await gigB.click();await expect(dialog.getByPlaceholder('Description',{exact:true})).toHaveCount(4)
  await expect(dialog.getByPlaceholder('Description',{exact:true}).first()).toHaveValue('TEST edited gig A')
  await gigB.click();await expect(dialog.getByPlaceholder('Description',{exact:true})).toHaveCount(3)
  await expect(dialog.getByPlaceholder('Description',{exact:true}).last()).toHaveValue('TEST manual row')
  await dialog.getByRole('button',{name:'Create invoice',exact:true}).click()
  await expect(dialog).toBeVisible()
  assert.equal(sql(`SELECT count(*) FROM invoices WHERE client_id='${clientId}'`),'0')
  for(const row of [2,3]){
   await dialog.getByRole('combobox',{name:`Type ${row}`,exact:true}).click()
   await page.getByRole('option',{name:'TEST zero VAT (0%)',exact:true}).click()
  }
  await expect(dialog.getByRole('status')).toHaveCount(0)
  if(width<1024) await dialog.locator('summary').filter({hasText:'Preview'}).click()
  const preview=dialog.locator('[data-invoice-preview]:visible');await expect(preview).toContainText('TEST hotel receipt')
  assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1),false)
  await page.screenshot({path:`../amida/review/implementation-invoice-initial-gigs-${role}-${width}-20261204.png`})
  const responsePromise=page.waitForResponse(r=>r.url().endsWith('/rpc/create_invoice_with_lines'))
  await dialog.getByRole('button',{name:'Create invoice',exact:true}).click();const response=await responsePromise
  const payload=response.request().postDataJSON();keys.push(payload.p_request_id);assert.equal(response.ok(),true,await response.text())
  const id=await response.json();saved.push(id);await dialog.waitFor({state:'hidden'})
  const db=JSON.parse(sql(`SELECT json_build_object('total',i.total,'lines',(SELECT json_agg(json_build_object('description',l.description,'amount',l.amount,'vat',l.vat_rate)) FROM invoice_lines l WHERE invoice_id=i.id)) FROM invoices i WHERE id='${id}'`))
  assert.equal(db.lines.length,3);assert.ok(db.lines.some((l:any)=>l.description.includes('TEST hotel receipt')&&l.amount===330));assert.ok(db.lines.some((l:any)=>l.description==='TEST manual row'&&l.amount===50))
  assert.equal(Number(db.total),Number(payload.p_invoice.total))
  evidence.push({role,width,failedInitialCloseThenNewFormUsable:true,initialRateFailureBlocksEditing:true,retryLoadsAllConvertedRows:true,receiptFetchedForClientGig:true,receiptConvertedToSEK:330,manualAndEditedRowsSurvive:true,missingTypeSaveBlocked:true,explicitZeroVAT:true,realSave:true,dbTotalMatchesSubmission:true,total:db.total,lines:db.lines})
  sql(`DELETE FROM invoices WHERE id='${id}'; DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${payload.p_request_id}'`)
  console.log('PASS',role,width)
 }
 fs.writeFileSync(`../amida/review/implementation-invoice-initial-gigs-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence,limits:['No real file or email/PDF sent','Controlled exchange rates; not live provider proof']},null,2))
 }finally{
  for(const id of saved)sql(`DELETE FROM invoices WHERE id='${id}'`)
  for(const key of keys)sql(`DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'`)
  sql(`DELETE FROM expenses WHERE id='${receipt}'; DELETE FROM gigs WHERE id IN('${a}','${b}'); DELETE FROM gig_types WHERE id IN('${typeId}','${zeroType}'); DELETE FROM clients WHERE id='${clientId}'`)
  sql(before?`UPDATE usage_tracking SET invoice_count=${Number(before)} WHERE user_id='${account.id}' AND ${period}`:`DELETE FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
