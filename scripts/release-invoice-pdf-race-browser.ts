import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).free
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' LIMIT 1`)
 const client=randomUUID(),ids=[randomUUID(),randomUUID(),randomUUID()]
 const first=Number(sql(`SELECT coalesce(max(invoice_number),0)+100 FROM invoices WHERE company_id='${company}'`))
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
  sql(`INSERT INTO clients(id,name,user_id,company_id) VALUES('${client}','TEST PDF identity','${account.id}','${company}')`)
  for(let i=0;i<3;i++)sql(`INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id,pdf_url) VALUES('${ids[i]}','${client}',${first+i},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}',${i<2?"'TEST placeholder path'":'null'})`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(15000)
  await page.route('**/TEST-pdf-*',route=>route.fulfill({status:200,contentType:'application/pdf',body:'%PDF-1.4\n%%EOF'}))
  for(const width of [390,1440]){
   let release!:()=>void;const held=new Promise<void>(r=>release=r)
   let arrived!:()=>void;const requested=new Promise<void>(r=>arrived=r)
   let finished!:()=>void;const oldFinished=new Promise<void>(r=>finished=r)
   const oldPattern=`**/api/invoices/${ids[0]}/sent-pdf`
   await page.route(oldPattern,async route=>{arrived();await held;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:'http://127.0.0.1:3102/TEST-pdf-A'})}).catch(()=>{});finished()})
   await page.route(`**/api/invoices/${ids[1]}/sent-pdf`,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:'http://127.0.0.1:3102/TEST-pdf-B'})}))
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
   const invoice=(n:number)=>page.locator('span:visible,td:visible').filter({hasText:new RegExp(`^#${n}$`)})
   await expect(invoice(first)).toBeVisible({timeout:60000});await invoice(first).click();await requested
   let editor=page.getByRole('dialog');await editor.getByRole('button',{name:'Cancel',exact:true}).click()
   await invoice(first+1).click();editor=page.getByRole('dialog')
   await expect(editor.getByRole('button',{name:'Save',exact:true})).toBeEnabled()
   if(width>=640)await expect(editor.locator('iframe')).toHaveAttribute('src','http://127.0.0.1:3102/TEST-pdf-B')
   else await expect(editor.getByRole('button',{name:'Sent invoice PDF',exact:true})).toBeEnabled()
   release();await oldFinished;await page.unroute(oldPattern)
   // A response was deliberately held across closing A and opening B.
   if(width>=640)await expect(editor.locator('iframe')).toHaveAttribute('src','http://127.0.0.1:3102/TEST-pdf-B')
   else {
    const request=page.waitForRequest(r=>r.url().endsWith('/TEST-pdf-B'))
    const download=page.waitForEvent('download')
    await editor.getByRole('button',{name:'Sent invoice PDF',exact:true}).click();await request;await download
   }
   await editor.getByRole('button',{name:'Cancel',exact:true}).click()
   await invoice(first+2).click();editor=page.getByRole('dialog')
   await expect(editor.getByRole('button',{name:'Save',exact:true})).toBeEnabled()
   await expect(editor.locator('iframe')).toHaveCount(0)
   await expect(editor.getByRole('button',{name:'Sent invoice PDF',exact:true})).toHaveCount(0)
   await editor.getByRole('button',{name:'Cancel',exact:true}).click()
   evidence.push({width,lateResponseDoesNotReplaceNextInvoice:true,noPdfDoesNotRetainPrevious:true,mobileDownloadUsesCurrentUrl:width<640})
   console.log('PASS PDF identity',width)
  }
  fs.writeFileSync('../amida/review/implementation-invoice-pdf-identity-20261204.json',JSON.stringify({localOnly:true,cases:evidence,limits:['Mock PDF URL responses and placeholder body; no real file parsing or PDF rendering verified. D1 remains deferred.']},null,2))
 }finally{
  sql(`DELETE FROM invoices WHERE id IN(${ids.map(id=>`'${id}'`).join(',')}); DELETE FROM clients WHERE id='${client}'`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
