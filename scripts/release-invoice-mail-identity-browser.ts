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
 const secondInvoice=randomUUID()
 const number=Number(sql(`SELECT coalesce(max(invoice_number),0)+100 FROM invoices WHERE company_id='${company}'`))
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 const login=await auth.auth.signInWithPassword({email:account.email,password:account.password});if(login.error)throw new Error(`Local test sign-in: ${login.error.status} ${login.error.code} ${login.error.message}`)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${c}','${name}','${account.id}','${company}'),('${activeClient}','${activeName}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${g}','TEST archive type',25,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id) VALUES('${g}','${c}','${g}','2026-12-10',100,'accepted','${account.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id) VALUES('${i}','${c}',${number},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}'); COMMIT;`)
  sql(`UPDATE clients SET email='release-recipient@amida.example' WHERE id='${c}'`)
  sql(`UPDATE invoices SET gig_id='${g}' WHERE id='${i}'; INSERT INTO expenses(id,gig_id,supplier,amount,amount_base,currency,date,user_id,company_id,attachment_url) VALUES('${randomUUID()}','${g}','TEST euro receipt',30,NULL,'EUR','2026-12-01','${account.id}','${company}','https://receipt.example/euro.pdf'),('${randomUUID()}','${g}','TEST SEK receipt',125,125,'SEK','2026-12-01','${account.id}','${company}','https://receipt.example/sek.pdf')`)
  sql(`INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id) VALUES('${secondInvoice}','${activeClient}',${number+1},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}'); UPDATE clients SET email='second-recipient@amida.example' WHERE id='${activeClient}'`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  let sendAttempts=0
  await page.route('**/api/invoices/send-email',async route=>{sendAttempts++;await route.abort()})
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'domcontentloaded',timeout:60000})
   await expect(page.getByRole('button').filter({has:page.getByText(companyName,{exact:true})})).toBeVisible({timeout:60000})
   const tabs=page.getByRole('tab');await expect(tabs).toHaveCount(5)
   for(const tab of await tabs.all())await expect(tab).toBeVisible()
   const mail=page.getByTitle('Send via email',{exact:true}).filter({visible:true})
   const target=page.locator(width<1024?'div.rounded-lg.border:visible':'tr:visible').filter({hasText:name}).filter({has:mail})
   await expect(target).toHaveCount(1);await target.getByTitle('Send via email',{exact:true}).click()
   const dialog=page.getByRole('dialog');await expect(dialog.getByRole('heading',{name:'Send invoice #'+number,exact:true})).toBeVisible()
   await expect(dialog.locator('#email')).toHaveValue('release-recipient@amida.example')
   await expect(dialog).toHaveCSS('opacity','1')
   await expect(dialog.getByText('TEST euro receipt',{exact:true})).toBeVisible()
   await dialog.getByRole('button',{name:'Select all',exact:true}).click()
   await expect(dialog.getByText('30 EUR · 125 SEK',{exact:true})).toBeVisible()
   await expect(dialog.getByText('155 SEK',{exact:true})).toHaveCount(0)
   if(width<640){for(const control of [dialog.locator('#email'),dialog.locator('#subject'),dialog.getByRole('button',{name:'Cancel',exact:true}),dialog.getByRole('button',{name:'Send invoice',exact:true})])assert.ok((await control.boundingBox())!.height>=44)}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/implementation-invoice-mail-identity-${role}-${width}-20261204.png`})
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toHaveCount(0)
   let release!:()=>void, arrived!:()=>void, finished!:()=>void
   const held=new Promise<void>(r=>release=r),ready=new Promise<void>(r=>arrived=r),done=new Promise<void>(r=>finished=r)
   const pattern='**/rest/v1/expenses*'
   await page.route(pattern,async route=>{
    const response=await route.fetch();const body=await response.json()
    assert.ok(body.some((row:{supplier:string})=>row.supplier==='TEST euro receipt'))
    arrived();await held;await route.fulfill({response,json:body});finished()
   })
   await target.getByTitle('Send via email',{exact:true}).click();await ready
   await expect(dialog.getByRole('button',{name:'Send invoice',exact:true})).toBeDisabled()
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   const second=page.locator(width<1024?'div.rounded-lg.border:visible':'tr:visible').filter({hasText:activeName}).filter({has:mail})
   await second.getByTitle('Send via email',{exact:true}).click()
   await expect(dialog.getByRole('heading',{name:'Send invoice #'+(number+1),exact:true})).toBeVisible()
   await expect(dialog.locator('#email')).toHaveValue('second-recipient@amida.example')
   await expect(dialog.getByRole('button',{name:'Send invoice',exact:true})).toBeEnabled()
   release();await done;await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
   await expect(dialog.getByText('TEST euro receipt',{exact:true})).toHaveCount(0)
   await expect(dialog.getByRole('checkbox')).toHaveCount(0)
   await expect(dialog.locator('#email')).toHaveValue('second-recipient@amida.example')
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await page.unroute(pattern)
   assert.equal(sendAttempts,0)
   evidence.push({role,width,tabs:await tabs.allTextContents(),directMailOpensCorrectInvoice:true,recipientCorrect:true,cancelCloses:true,mixedCurrencySubtotalsCorrect:true,lateSuccessfulReceiptResponseCannotContaminateOtherInvoice:true,previousSelectionCleared:true,noSendRequest:true,noHorizontalOverflow:true})
   console.log('PASS direct actions',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-invoice-mail-identity-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence},null,2))
 }finally{
  sql(`DELETE FROM expenses WHERE gig_id='${g}'; DELETE FROM invoices WHERE id IN ('${i}','${secondInvoice}'); DELETE FROM gigs WHERE id='${g}'; DELETE FROM gig_types WHERE id='${g}'; DELETE FROM clients WHERE id IN ('${c}','${activeClient}')`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
