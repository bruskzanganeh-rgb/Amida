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
 sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${clientId}','TEST receipt flow','${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${typeId}','TEST mixed VAT','TEST mixed VAT',25,'${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${zeroType}','TEST zero VAT','TEST zero VAT',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${a}','${clientId}','${typeId}','2026-12-01',100,'SEK','completed','TEST gig A','${account.id}','${company}'),('${b}','${clientId}','${typeId}','2026-12-02',200,'SEK','completed','TEST gig B','${account.id}','${company}'); INSERT INTO expenses(id,gig_id,supplier,amount,amount_base,currency,date,user_id,company_id) VALUES('${receipt}','${a}','TEST hotel receipt',30,330,'EUR','2026-12-01','${account.id}','${company}'); COMMIT;`)
 const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 const page=await context.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.setDefaultTimeout(10000)
 for(const width of [390,1440]){
  sql(`UPDATE gigs SET status='completed' WHERE id IN('${a}','${b}')`)
  await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'networkidle',timeout:60000});await page.locator('a[href="/finance"]:visible').first().click();await page.waitForURL('**/finance',{timeout:60000,waitUntil:'domcontentloaded'})
  await page.getByRole('button',{name:'New invoice',exact:true}).click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible({timeout:60000})
  await dialog.getByRole('combobox').first().click();await page.getByRole('option',{name:'TEST receipt flow',exact:true}).click()
  const gigA=dialog.getByText('TEST mixed VAT - TEST gig A',{exact:true});const gigB=dialog.getByText('TEST mixed VAT - TEST gig B',{exact:true})
  await gigA.click();await dialog.getByPlaceholder('Description',{exact:true}).first().fill('TEST edited gig A')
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
  await page.screenshot({path:`../amida/review/implementation-invoice-edit-navigation-browser-${role}-${width}-20261204.png`})
  const responsePromise=page.waitForResponse(r=>r.url().endsWith('/rpc/create_invoice_with_lines'))
  await dialog.getByRole('button',{name:'Create invoice',exact:true}).click();const response=await responsePromise
  const payload=response.request().postDataJSON();keys.push(payload.p_request_id);assert.equal(response.ok(),true,await response.text())
  const id=await response.json();saved.push(id);await dialog.waitFor({state:'hidden'})
  const db=JSON.parse(sql(`SELECT json_build_object('total',i.total,'lines',(SELECT json_agg(json_build_object('description',l.description,'amount',l.amount,'vat',l.vat_rate)) FROM invoice_lines l WHERE invoice_id=i.id)) FROM invoices i WHERE id='${id}'`))
  assert.equal(db.lines.length,3);assert.ok(db.lines.some((l:any)=>l.description.includes('TEST hotel receipt')&&l.amount===330));assert.ok(db.lines.some((l:any)=>l.description==='TEST manual row'&&l.amount===50))
  assert.equal(Number(db.total),Number(payload.p_invoice.total))
  const number=sql(`SELECT invoice_number FROM invoices WHERE id='${id}'`)
  const numberLabel=page.locator('span:visible,td:visible').filter({hasText:new RegExp(`^#${number}$`)})
  await expect(numberLabel).toHaveCount(1);await numberLabel.click()
  const editor=page.getByRole('dialog')
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toBeEnabled()
  await editor.getByRole('spinbutton',{name:'Amount 1',exact:true}).fill('120')
  await expect(editor.locator('#total')).toHaveValue('530')
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click()
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toHaveValue('120')
  let warned=false
  page.once('dialog',async prompt=>{assert.equal(prompt.type(),'beforeunload');warned=true;await prompt.dismiss()})
  try { await page.reload({waitUntil:'domcontentloaded',timeout:10000}) } catch(error) { assert.equal(warned,true); assert.match(String(error),/ERR_ABORTED|aborted|page.reload: Timeout/i) }
  assert.equal(warned,true)
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toHaveValue('120')
  await editor.getByRole('button',{name:'Cancel',exact:true}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click()
  await expect(editor).toHaveCount(0)
  await numberLabel.click()
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toHaveValue('100')
  await editor.getByRole('spinbutton',{name:'Amount 1',exact:true}).fill('120')

  await page.evaluate(()=>history.back())
  await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click()
  await expect(page).toHaveURL(/\/finance$/)
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toHaveValue('120')
  await page.evaluate(()=>history.back())
  await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  assert.equal(Number(sql(`SELECT total FROM invoices WHERE id='${id}'`)),505)
  await page.locator('a[href="/finance"]:visible').first().click();await page.waitForURL('**/finance',{timeout:60000,waitUntil:'domcontentloaded'})
  await numberLabel.click()
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toHaveValue('100')
  await editor.getByRole('spinbutton',{name:'Amount 1',exact:true}).fill('120')
  assert.equal(await editor.evaluate(e=>e.scrollWidth>e.clientWidth+1),false)
  await page.screenshot({path:`../amida/review/implementation-invoice-edit-navigation-browser-${role}-${width}-20261204.png`})
  let releaseSave!:()=>void;const heldSave=new Promise<void>(r=>releaseSave=r)
  let saveArrived!:()=>void;const saveStarted=new Promise<void>(r=>saveArrived=r)
  await page.route('**/rest/v1/rpc/edit_invoice_with_lines',async route=>{saveArrived();await heldSave;await route.continue()})
  const editResponse=page.waitForResponse(r=>r.url().endsWith('/rpc/edit_invoice_with_lines'))
  await editor.getByRole('button',{name:'Save',exact:true}).click();await saveStarted
  await page.evaluate(()=>history.back())
  await expect(page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true})).toBeDisabled()
  await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click()
  releaseSave()
  const edited=await editResponse;assert.equal(edited.ok(),true,await edited.text())
  await page.unroute('**/rest/v1/rpc/edit_invoice_with_lines')
  await expect(page).toHaveURL(/\/finance$/)
  await expect(editor).toHaveCount(0)
  assert.equal(Number(sql(`SELECT total FROM invoices WHERE id='${id}'`)),530)
  assert.equal(Number(sql(`SELECT amount FROM invoice_lines WHERE invoice_id='${id}' AND description='TEST edited gig A'`)),120)
  assert.equal(sql(`SELECT count(*) FROM invoice_lines WHERE invoice_id='${id}'`),'3')
  evidence.push({role,width,navigationCannotDiscardWhileSaving:true,browserBackRejectedPreservesChanges:true,browserBackAcceptedDiscardsOnlyLocalChanges:true,keepEditingRetainsChanges:true,reloadCancelledRetainsChanges:true,discardRestoresSavedData:true,realEditRowsAndTotal:true,editedTotal:530,receiptFetchedForClientGig:true,receiptConvertedToSEK:330,manualAndEditedRowsSurvive:true,missingTypeSaveBlocked:true,explicitZeroVAT:true,realSave:true,dbTotalMatchesSubmission:true,total:db.total,lines:db.lines})
  sql(`DELETE FROM invoices WHERE id='${id}'; DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${payload.p_request_id}'`)
  console.log('PASS',role,width)
 }
 fs.writeFileSync(`../amida/review/implementation-invoice-edit-navigation-browser-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence,limits:['No real file or email/PDF sent','Stored EUR conversion is fixture, not live rate proof']},null,2))
 }finally{
  for(const id of saved)sql(`DELETE FROM invoices WHERE id='${id}'`)
  for(const key of keys)sql(`DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'`)
  sql(`DELETE FROM expenses WHERE id='${receipt}'; DELETE FROM gigs WHERE id IN('${a}','${b}'); DELETE FROM gig_types WHERE id IN('${typeId}','${zeroType}'); DELETE FROM clients WHERE id='${clientId}'`)
  sql(before?`UPDATE usage_tracking SET invoice_count=${Number(before)} WHERE user_id='${account.id}' AND ${period}`:`DELETE FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
