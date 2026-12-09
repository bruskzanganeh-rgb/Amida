import {createServer} from 'node:http'
import {createClient} from '@supabase/supabase-js'
import {PDFDocument} from 'pdf-lib'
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
 const ids=Array.from({length:6},()=>randomUUID());const [clientId,typeId,a,b,receipt,zeroType]=ids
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

 const receiptPdf=await PDFDocument.create();receiptPdf.addPage().drawText('LOCAL personally paid receipt 30 EUR')
 const receiptBytes=Buffer.from(await receiptPdf.save());const receiptPath=`${account.id}/mail-ui-${receipt}.pdf`
 const captures:any[]=[]
 const server=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const body=JSON.parse(Buffer.concat(chunks).toString());if(req.url!=='/emails'||body.to?.some((v:string)=>!v.endsWith('@amida.example'))){res.writeHead(400);res.end();return};captures.push(body);res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:randomUUID()}))})
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(58400,'127.0.0.1',resolve)})
 const browser=await chromium.launch({headless:true});const saved:string[]=[];const keys:string[]=[];const evidence=[]
 try{
 assert.ifError((await service.storage.from('expenses').upload(receiptPath,receiptBytes,{contentType:'application/pdf'})).error)
 const receiptUrl=service.storage.from('expenses').getPublicUrl(receiptPath).data.publicUrl
 sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${clientId}','TEST receipt flow','${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${typeId}','TEST mixed VAT','TEST mixed VAT',25,'${account.id}','${company}'); INSERT INTO gig_types(id,name,name_en,vat_rate,user_id,company_id) VALUES('${zeroType}','TEST zero VAT','TEST zero VAT',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${a}','${clientId}','${typeId}','2026-12-01',100,'SEK','completed','TEST gig A','${account.id}','${company}'),('${b}','${clientId}','${typeId}','2026-12-02',200,'SEK','completed','TEST gig B','${account.id}','${company}'); INSERT INTO expenses(id,gig_id,supplier,amount,amount_base,currency,date,user_id,company_id) VALUES('${receipt}','${a}','TEST hotel receipt',30,330,'EUR','2026-12-01','${account.id}','${company}'); COMMIT;`)
 sql(`UPDATE clients SET email='release-recipient@amida.example' WHERE id='${clientId}'; UPDATE expenses SET is_private=true,attachment_url='${receiptUrl}' WHERE id='${receipt}'; INSERT INTO gig_dates(gig_id,date,user_id,company_id) VALUES('${a}','2026-12-01','${account.id}','${company}'),('${a}','2026-12-02','${account.id}','${company}')`)
 const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 const page=await context.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.setDefaultTimeout(10000)
 for(const width of [390,1440]){
  sql(`UPDATE gigs SET status='completed' WHERE id IN('${a}','${b}')`)
  await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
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
  await page.screenshot({path:`../amida/review/implementation-invoice-receipts-${role}-${width}-20261204.png`})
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
  await page.screenshot({path:`../amida/review/implementation-invoice-mail-ui-${role}-${width}-20261205.png`})
  const sendResponse=page.waitForResponse(r=>r.url().endsWith('/api/invoices/send-email'))
  await sendDialog.getByRole('button',{name:'Send invoice',exact:true}).click()
  const sent=await sendResponse;assert.equal(sent.status(),200,await sent.text())
  await expect(sendDialog).toHaveCount(0)
  assert.equal(sql(`SELECT status FROM invoices WHERE id='${id}'`),'sent')
  assert.equal(Number(sql(`SELECT total FROM invoices WHERE id='${id}'`)),db.total)
  const captured=captures.at(-1);assert.equal(captured.attachments.length,2)
  assert.deepEqual(Buffer.from(captured.attachments[1].content,'base64'),receiptBytes)
  assert.ok((await PDFDocument.load(Buffer.from(captured.attachments[0].content,'base64'))).getPageCount()>0)
  await cleanupInvoiceMail(id)
  evidence.push({role,width,reopenedRowsAndTotalCorrect:true,mailSentViaUIToLoopback:true,exactReceiptAttached:true,totalNotDuplicatedByAttachment:true,receiptFetchedForClientGig:true,receiptConvertedToSEK:330,manualAndEditedRowsSurvive:true,missingTypeSaveBlocked:true,explicitZeroVAT:true,realSave:true,dbTotalMatchesSubmission:true,total:db.total,lines:db.lines})
  sql(`DELETE FROM invoices WHERE id='${id}'; DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${payload.p_request_id}'`)
  console.log('PASS',role,width)
 }
 fs.writeFileSync(`../amida/review/implementation-invoice-mail-ui-${role}-20261205.json`,JSON.stringify({localOnly:true,cases:evidence,limits:['Gig and personally-paid receipt created as local fixtures, not through UI','SDK loopback capture, not external email delivery','Stored EUR conversion is fixture, not live rate proof']},null,2))
 }finally{
  await new Promise<void>(resolve=>server.close(()=>resolve()))
  await service.storage.from('expenses').remove([receiptPath,...saved.map(id=>`invoices/${id}/sent.pdf`)])
  for(const id of saved){await cleanupInvoiceMail(id);sql(`DELETE FROM invoices WHERE id='${id}'`)}
  for(const key of keys)sql(`DELETE FROM invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'`)
  sql(`DELETE FROM expenses WHERE id='${receipt}'; DELETE FROM gig_dates WHERE gig_id IN('${a}','${b}'); DELETE FROM gigs WHERE id IN('${a}','${b}'); DELETE FROM gig_types WHERE id IN('${typeId}','${zeroType}'); DELETE FROM clients WHERE id='${clientId}'`)
  sql(before?`UPDATE usage_tracking SET invoice_count=${Number(before)} WHERE user_id='${account.id}' AND ${period}`:`DELETE FROM usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  if(beforeEmail) sql(`UPDATE usage_tracking SET email_send_count=${Number(beforeEmail)} WHERE user_id='${account.id}' AND ${period}`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
