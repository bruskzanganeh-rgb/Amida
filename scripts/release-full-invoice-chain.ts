import {createServer} from 'node:http'
import {createClient} from '@supabase/supabase-js'
import {PDFDocument} from 'pdf-lib'
import {extractText} from 'unpdf'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','pro','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`);assert.match(company,/^[0-9a-f-]{36}$/)
 const ids=Array.from({length:6},()=>randomUUID());const [clientId,typeId,unusedA,b,unusedReceipt,zeroType]=ids;let a=unusedA,receipt=unusedReceipt;const uiGigs:string[]=[],uiReceipts:string[]=[],uiPaths:string[]=[]
 const period="year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()))"
 const before=sql(`SELECT invoice_count FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
 const beforeEmail=sql(`SELECT email_send_count FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const service=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 async function cleanupInvoiceMail(id:string){
  const bucket=service.storage.from('expenses'),prefix=`invoices/${id}`
  const files=await bucket.list(prefix);assert.ifError(files.error)
  if(files.data?.length)assert.ifError((await bucket.remove(files.data.map(file=>`${prefix}/${file.name}`))).error)
  sql(`DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE invoice_id='${id}'); DELETE FROM invoice_mail_dispatches WHERE invoice_id='${id}'; DELETE FROM activity_events WHERE entity_id='${id}'`)
 }

 const receiptPdf=await PDFDocument.create();receiptPdf.addPage().drawText('LOCAL personally paid receipt 330 SEK')
 const receiptBytes=Buffer.from(await receiptPdf.save());const receiptPath=`${account.id}/mail-ui-${unusedReceipt}.pdf`
 const captures:any[]=[]
 const server=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const body=JSON.parse(Buffer.concat(chunks).toString());if(req.url!=='/emails'||body.to?.some((v:string)=>!v.endsWith('@amida.example'))){res.writeHead(400);res.end();return};captures.push(body);res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:randomUUID()}))})
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(58400,'127.0.0.1',resolve)})
 const browser=await chromium.launch({headless:true});const saved:string[]=[];const keys:string[]=[];const evidence=[]
 try{
 sql(`BEGIN; INSERT INTO clients(id,name,email,user_id,company_id) VALUES('${clientId}','TEST receipt flow','release-recipient@amida.example','${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${typeId}','TEST mixed VAT','TEST mixed VAT',25,'${account.id}','${company}'),('${zeroType}','TEST zero VAT','TEST zero VAT',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${b}','${clientId}','${typeId}','2026-12-02',200,'SEK','completed','TEST gig B','${account.id}','${company}'); COMMIT;`)
 const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 const page=await context.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.setDefaultTimeout(10000)
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
  console.log('DASHBOARD',role,width)
  const draftResponse=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft')&&r.request().method()==='POST')
  await page.getByRole('button',{name:'New event',exact:true}).click()
  const draft=await draftResponse;assert.equal(draft.status(),200);a=(await draft.json()).id;uiGigs.push(a)
  const gigDialog=page.getByRole('dialog')
  const dates=gigDialog.locator('button[aria-pressed]:not([disabled])')
  await dates.nth(1).click();await dates.nth(2).click()
  if(width<1024)await gigDialog.getByRole('button',{name:'Next',exact:true}).click()
  await gigDialog.getByPlaceholder(/Beethoven/).fill('TEST gig A')
  await gigDialog.getByTestId('gig-type-select').click();await page.getByRole('option',{name:'TEST mixed VAT (25%)',exact:true}).click()
  await gigDialog.getByRole('combobox',{name:'Client',exact:true}).click();await page.getByRole('option',{name:'TEST receipt flow',exact:true}).click()
  await gigDialog.getByPlaceholder('0',{exact:true}).fill('100')
  await gigDialog.getByTestId('gig-status-select').click();await page.getByRole('option',{name:'Completed',exact:true}).click()
  const gigSave=page.waitForResponse(r=>r.url().endsWith('/rpc/save_gig_with_dates'))
  await gigDialog.getByRole('button',{name:'Create event',exact:true}).click();const gigSaved=await gigSave;assert.equal(gigSaved.status(),200,await gigSaved.text());await expect(gigDialog).toHaveCount(0)
  assert.equal(sql(`SELECT count(*) FROM gig_dates WHERE gig_id='${a}'`),'2')
  console.log('GIG SAVED',role,width)
  await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
  const receiptDialog=page.getByRole('dialog')
  await receiptDialog.locator('#receipt-file').setInputFiles({name:'personal-outlay.pdf',mimeType:'application/pdf',buffer:receiptBytes})
  await receiptDialog.getByRole('button',{name:'Manual entry',exact:true}).click()
  await receiptDialog.locator('#date').fill('2026-12-01');await receiptDialog.locator('#supplier').fill('TEST hotel receipt');await receiptDialog.locator('#amount').fill('330')
  await receiptDialog.getByRole('checkbox').check()
  if(width<768){await receiptDialog.getByRole('combobox').last().click();await page.getByRole('option').filter({hasText:'TEST gig A'}).click()}
  else await receiptDialog.getByRole('button').filter({hasText:'TEST gig A'}).click()
  const receiptSave=page.waitForResponse(r=>r.url().endsWith('/api/expenses/create-with-receipt'))
  await receiptDialog.getByRole('button',{name:'Save expense',exact:true}).click();const receiptSaved=await receiptSave.catch(async error=>{await page.screenshot({path:`../amida/review/implementation-full-chain-failure-${role}-${width}-20261205.png`});console.log('RECEIPT FAILURE UI',await receiptDialog.innerText());throw error});assert.equal(receiptSaved.status(),200,await receiptSaved.text());await expect(receiptDialog).toHaveCount(0)
  const expense=JSON.parse(sql(`SELECT row_to_json(e) FROM expenses e WHERE gig_id='${a}' AND supplier='TEST hotel receipt'`));receipt=expense.id;uiReceipts.push(receipt)
  assert.equal(expense.is_private,true);assert.equal(Number(expense.amount),330);assert.equal(expense.currency,'SEK');assert.ok(expense.attachment_url)
  uiPaths.push(decodeURIComponent(new URL(expense.attachment_url).pathname.split('/expenses/')[1]))
  await page.screenshot({path:`../amida/review/implementation-full-invoice-chain-${role}-${width}-20261205.png`})
  await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'domcontentloaded',timeout:60000})
  await page.getByRole('button',{name:'New invoice',exact:true}).first().click();const dialog=page.getByRole('dialog')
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
  await page.screenshot({path:`../amida/review/implementation-full-chain-preview-${role}-${width}-20261205.png`})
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
  await expect(editor.getByRole('spinbutton',{name:'Amount 1',exact:true})).toHaveValue('100')
  await expect(editor.getByRole('spinbutton',{name:'Amount 2',exact:true})).toHaveValue('330')
  await expect(editor.locator('#total')).toHaveValue(String(db.total))
  await editor.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(editor).toHaveCount(0)
  const mail=page.getByTitle('Send via email',{exact:true}).filter({visible:true})
  const target=page.locator(width<1024?'div.rounded-lg.border:visible':'tr:visible').filter({hasText:'TEST receipt flow'}).filter({has:mail})
  await expect(target).toHaveCount(1);await target.getByTitle('Send via email',{exact:true}).click()
  const sendDialog=page.getByRole('dialog')
  await expect(sendDialog.locator('#email')).toHaveValue('release-recipient@amida.example')
  await sendDialog.getByRole('button',{name:'Select all',exact:true}).click()
  await page.screenshot({path:`../amida/review/implementation-full-invoice-chain-${role}-${width}-20261205.png`})
  const sendResponse=page.waitForResponse(r=>r.url().endsWith('/api/invoices/send-email'))
  await sendDialog.getByRole('button',{name:'Send invoice',exact:true}).click()
  const sent=await sendResponse;assert.equal(sent.status(),200,await sent.text())
  await expect(sendDialog).toHaveCount(0)
  assert.equal(sql(`SELECT status FROM invoices WHERE id='${id}'`),'sent')
  assert.equal(Number(sql(`SELECT total FROM invoices WHERE id='${id}'`)),db.total)
  const captured=captures.at(-1);assert.equal(captured.attachments.length,2)
  assert.deepEqual(Buffer.from(captured.attachments[1].content,'base64'),receiptBytes)
  assert.ok((await PDFDocument.load(Buffer.from(captured.attachments[0].content,'base64'))).getPageCount()>0)
  const pdfText=await extractText(new Uint8Array(Buffer.from(captured.attachments[0].content,'base64')),{mergePages:true})
  for(const label of ['TEST edited gig A','TEST hotel receipt','TEST manual row'])assert.ok(pdfText.text.includes(label),'PDF missing '+label)
  assert.match(pdfText.text.replace(/\s/g,''),/505[,.]00/)
  await cleanupInvoiceMail(id)
  evidence.push({role,width,reopenedRowsAndTotalCorrect:true,pdfContainsAllRowsAnd505Total:true,mailSentViaUIToLoopback:true,exactReceiptAttached:true,totalNotDuplicatedByAttachment:true,receiptFetchedForClientGig:true,personallyPaidSEKReceiptCreatedViaUI:330,multiDateGigCreatedViaUI:true,manualAndEditedRowsSurvive:true,missingTypeSaveBlocked:true,explicitZeroVAT:true,realSave:true,dbTotalMatchesSubmission:true,total:db.total,lines:db.lines})
  sql(`DELETE FROM invoices WHERE id='${id}'; DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${payload.p_request_id}'`)
  await service.storage.from('expenses').remove([uiPaths.at(-1)!])
  sql(`DELETE FROM expenses WHERE gig_id='${a}'; DELETE FROM gig_dates WHERE gig_id='${a}'; DELETE FROM gigs WHERE id='${a}'`)
  console.log('PASS',role,width)
 }
 fs.writeFileSync(`../amida/review/implementation-full-invoice-chain-${role}-20261205.json`,JSON.stringify({localOnly:true,cases:evidence,limits:['Client, types and optional second gig remain local fixtures','SDK loopback capture, not external email delivery','SEK outlay; foreign-currency behavior covered separately; AI scan not invoked']},null,2))
 }finally{
  await new Promise<void>(resolve=>server.close(()=>resolve()))
  await service.storage.from('expenses').remove([...uiPaths,...saved.map(id=>`invoices/${id}/sent.pdf`)])
  for(const id of saved){await cleanupInvoiceMail(id);sql(`DELETE FROM invoices WHERE id='${id}'`)}
  for(const key of keys)sql(`DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'`)
  for(const gid of uiGigs)sql(`DELETE FROM expenses WHERE gig_id='${gid}'; DELETE FROM gig_dates WHERE gig_id='${gid}'; DELETE FROM gigs WHERE id='${gid}'`)
  sql(`DELETE FROM expenses WHERE id='${receipt}'; DELETE FROM gig_dates WHERE gig_id IN('${a}','${b}'); DELETE FROM gigs WHERE id IN('${a}','${b}'); DELETE FROM gig_types WHERE id IN('${typeId}','${zeroType}'); DELETE FROM clients WHERE id='${clientId}'`)
  sql(before?`UPDATE usage_tracking SET invoice_count=${Number(before)} WHERE user_id='${account.id}' AND ${period}`:`DELETE FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  if(beforeEmail) sql(`UPDATE usage_tracking SET email_send_count=${Number(beforeEmail)} WHERE user_id='${account.id}' AND ${period}`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
