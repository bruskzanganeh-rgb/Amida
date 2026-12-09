// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { PDFDocument } from 'pdf-lib'
import { extractText } from 'unpdf'
import { expect, it } from 'vitest'
import { authFetch, getAdminClient, TEST_COMPANY_ID, TEST_OWNER_ID } from './helpers'
const sql = (query: string) => execFileSync('/opt/homebrew/opt/libpq/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query], {encoding:'utf8'}).trim()

it('sends generated invoice PDF and exact selected receipt to loopback capture, then records sent status', async () => {
  const [client,gig,expense,invoice,gigType] = Array.from({length:5},()=>randomUUID())
  const sendId=randomUUID(),reminderId=randomUUID()
  const message='Thanks & <ensemble>\r\n<img src="https://tracker.invalid">'
  const reminderMessage='Reminder <script>alert(1)</script>'
  const storage = getAdminClient().storage.from('expenses')
  const path = `${TEST_OWNER_ID}/mail-test-${expense}.pdf`
  const docStorage = getAdminClient().storage.from('gig-attachments')
  const docPath = `${gig}/mail document.pdf`
  const document = await PDFDocument.create(); document.addPage().drawText('LOCAL TEST CONTRACT')
  const documentBytes = Buffer.from(await document.save())
  const receipt = await PDFDocument.create(); receipt.addPage().drawText('LOCAL TEST RECEIPT 125 SEK')
  const receiptBytes = Buffer.from(await receipt.save())
  const captured: any[] = []
  const server = createServer(async (req,res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (req.url !== '/emails' || data.to?.some((address: string)=>!address.endsWith('@amida.example'))) {
      res.writeHead(400,{'content-type':'application/json'}); res.end(JSON.stringify({message:'Test addresses only'})); return
    }
    captured.push(data)
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:randomUUID()}))
  })
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(58400,'127.0.0.1',resolve)})
  try {
    const uploader = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {auth:{persistSession:false}})
    const login = await uploader.auth.signInWithPassword({email:process.env.E2E_EMAIL!,password:process.env.E2E_PASSWORD!})
    expect(login.error).toBeNull()
    expect((await uploader.storage.from('expenses').upload(path,receiptBytes,{contentType:'application/pdf'})).error).toBeNull()
    const url = storage.getPublicUrl(path).data.publicUrl
    expect((await uploader.storage.from('gig-attachments').upload(docPath,documentBytes,{contentType:'application/pdf'})).error).toBeNull()
    const signed = await docStorage.createSignedUrl(docPath,60)
    expect(signed.error).toBeNull()
    sql(`BEGIN;
      INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','Local mail client','${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${gigType}','Local mail type',0,'${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      INSERT INTO gigs(id,gig_type_id,date,fee,status,user_id,company_id) VALUES('${gig}','${gigType}','2026-12-01',1000,'completed','${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      INSERT INTO gig_attachments(gig_id,file_name,file_path,file_size,file_type,category,user_id,company_id) VALUES('${gig}','mail document.pdf','${docPath}',${documentBytes.length},'application/pdf','invoice_doc','${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      INSERT INTO expenses(id,gig_id,date,supplier,amount,amount_base,currency,is_private,attachment_url,user_id,company_id) VALUES('${expense}','${gig}','2026-12-01','Personal outlay',125,125,'SEK',true,'${url}','${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      INSERT INTO invoices(id,client_id,gig_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,status,user_id,company_id) VALUES('${invoice}','${client}','${gig}',8801,'2026-12-01','2026-12-31',1125,0,0,1125,'SEK','draft','${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      INSERT INTO invoice_lines(invoice_id,description,amount,vat_rate,sort_order,user_id,company_id) VALUES('${invoice}','Performance',1000,0,0,'${TEST_OWNER_ID}','${TEST_COMPANY_ID}'),('${invoice}','Personal outlay',125,0,1,'${TEST_OWNER_ID}','${TEST_COMPANY_ID}');
      COMMIT;`)
    for(const endpoint of ['send-email','send-reminder']){
      const rejected=await authFetch('/api/invoices/'+endpoint,{method:'POST',body:JSON.stringify({invoiceId:invoice,to:'release-recipient@amida.example',subject:'Legacy request',message})})
      expect(rejected.status).toBe(400)
      expect(await rejected.json()).toMatchObject({notStarted:true,code:'CLIENT_UPDATE_REQUIRED'})
    }
    expect(captured).toHaveLength(0)
    expect(sql(`SELECT count(*) FROM invoice_mail_dispatches WHERE invoice_id='${invoice}'`)).toBe('0')
    expect(sql(`SELECT status FROM invoices WHERE id='${invoice}'`)).toBe('draft')
    const response = await authFetch('/api/invoices/send-email',{method:'POST',body:JSON.stringify({requestId:sendId,invoiceId:invoice,to:'release-recipient@amida.example',subject:'LOCAL TEST invoice',message,attachmentUrls:[url,signed.data!.signedUrl]})})
    const result = await response.json()
    expect(response.status,JSON.stringify(result)).toBe(200)
    expect(captured).toHaveLength(1)
    expect(captured[0].text).toBe(message)
    expect(captured[0].html).toBe('<p>Thanks &amp; &lt;ensemble&gt;<br>&lt;img src=&quot;https://tracker.invalid&quot;&gt;</p>')
    expect(captured[0].attachments).toHaveLength(3)
    expect(result.invoiceUpdatePending).toBe(false)
    const invoicePdf = Buffer.from(captured[0].attachments[0].content,'base64')
    expect((await PDFDocument.load(invoicePdf)).getPageCount()).toBeGreaterThan(0)
    expect(Buffer.from(captured[0].attachments[1].content,'base64')).toEqual(receiptBytes)
    expect(Buffer.from(captured[0].attachments[2].content,'base64')).toEqual(documentBytes)
    const text = await extractText(new Uint8Array(invoicePdf),{mergePages:true})
    expect(text.text).toContain('Performance')
    expect(text.text).toContain('Personal outlay')
    expect(text.text.replace(/\s/g,'')).toMatch(/1[,.]?125/)
    expect(sql(`SELECT pdf_url FROM invoices WHERE id='${invoice}'`)).toBe(`invoices/${invoice}/dispatch-${sendId}.pdf`)
    expect(sql(`SELECT status FROM invoices WHERE id='${invoice}'`)).toBe('sent')
    expect(sql(`SELECT total FROM invoices WHERE id='${invoice}'`)).toBe('1125.00')
    const reminderResponse = await authFetch('/api/invoices/send-reminder',{method:'POST',body:JSON.stringify({requestId:reminderId,invoiceId:invoice,to:'release-recipient@amida.example',subject:'LOCAL TEST reminder',message:reminderMessage})})
    const reminderResult = await reminderResponse.json()
    expect(reminderResponse.status,JSON.stringify(reminderResult)).toBe(200)
    expect(reminderResult.reminderHistoryPending).toBe(false)
    expect(reminderResult.reminderNumber).toBe(1)
    for (const event of ['invoice_sent','invoice_reminder_sent']) expect(sql(`SELECT count(*) FROM activity_events WHERE user_id='${TEST_OWNER_ID}' AND entity_id='${invoice}' AND event_type='${event}'`)).toBe('1')
    expect(captured).toHaveLength(2)
    expect(captured[1].text).toBe(reminderMessage)
    expect(captured[1].html).toBe('<p>Reminder &lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(captured[1].attachments).toHaveLength(1)
    expect(sql(`SELECT reminder_number FROM invoice_reminders WHERE invoice_id='${invoice}'`)).toBe('1')
    expect(sql(`SELECT total FROM invoices WHERE id='${invoice}'`)).toBe('1125.00')

    expect(result.archivePending).toBe(false);expect(reminderResult.archivePending).toBe(false)
    const replay=await authFetch('/api/invoices/send-email',{method:'POST',body:JSON.stringify({requestId:sendId,invoiceId:invoice,to:'release-recipient@amida.example',subject:'LOCAL TEST invoice',message,attachmentUrls:[url,signed.data!.signedUrl]})})
    expect(replay.status).toBe(200);expect(captured).toHaveLength(2)
    const reminderReplay=await authFetch('/api/invoices/send-reminder',{method:'POST',body:JSON.stringify({requestId:reminderId,invoiceId:invoice,to:'release-recipient@amida.example',subject:'LOCAL TEST reminder',message:reminderMessage})})
    expect(reminderReplay.status).toBe(200);expect(captured).toHaveLength(2)
    expect(sql(`SELECT count(*) FROM account_external_operations o JOIN invoice_mail_dispatches d ON d.operation_id=o.id WHERE d.invoice_id='${invoice}' AND o.state='finished'`)).toBe('2')
    const archived=await storage.download(`invoices/${invoice}/dispatch-${sendId}.pdf`)
    expect(archived.error).toBeNull();expect(Buffer.from(await archived.data!.arrayBuffer())).toEqual(invoicePdf)

  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
    await docStorage.remove([docPath])
    await storage.remove([path,`invoices/${invoice}/dispatch-${sendId}.pdf`,`invoices/${invoice}/dispatch-${reminderId}.pdf`])
    sql(`DELETE FROM account_external_operations WHERE id IN (SELECT operation_id FROM invoice_mail_dispatches WHERE invoice_id='${invoice}'); DELETE FROM invoice_mail_dispatches WHERE invoice_id='${invoice}'; DELETE FROM activity_events WHERE entity_id='${invoice}' AND user_id='${TEST_OWNER_ID}'; DELETE FROM invoices WHERE id='${invoice}'; DELETE FROM expenses WHERE id='${expense}'; DELETE FROM gig_attachments WHERE gig_id='${gig}'; DELETE FROM gigs WHERE id='${gig}'; DELETE FROM gig_types WHERE id='${gigType}'; DELETE FROM clients WHERE id='${client}'`)
  }
},60_000)
