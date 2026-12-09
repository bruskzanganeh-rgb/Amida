import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect as baseExpect} from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:20000})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const role of ['free','owner','member']){
  const jar=new Map<string,string>(),account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();let fail=true;let downloads=0
  page.on('download',()=>downloads++)
  const pdf=await PDFDocument.create();pdf.addPage();const pdfBytes=Buffer.from(await pdf.save())
  const zip=new JSZip();zip.file('test.txt','TEST receipt');const zipBytes=await zip.generateAsync({type:'nodebuffer'})
  const date=new Date().toISOString().slice(0,10)
  await page.route('**/rest/v1/expenses?**',async route=>{
   if(!new URL(route.request().url()).searchParams.get('select')?.includes('attachment_url'))return route.continue()
   await route.fulfill({json:[{date,amount:30,currency:'EUR',attachment_url:'test-receipt'}]})
  })
  await page.route('**/rest/v1/invoices?**',async route=>{
   if(!new URL(route.request().url()).searchParams.get('select')?.includes('original_pdf_url'))return route.continue()
   await route.fulfill({json:[{id:'test-invoice',invoice_number:1,invoice_date:date,total:100,status:'sent',currency:'SEK',original_pdf_url:null}]})
  })
  await page.route('**/api/expenses/export?**',async route=>{
   if(fail)return route.fulfill({status:502,json:{error:'TEST missing receipt'}})
   const isZip=new URL(route.request().url()).searchParams.get('format')==='zip'
   await route.fulfill({status:200,contentType:isZip?'application/zip':'application/pdf',body:isZip?zipBytes:pdfBytes})
  })
  await page.route('**/api/invoices/test-invoice/pdf',route=>route.fulfill({status:200,contentType:'application/pdf',body:pdfBytes}))
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/documents?tab=export',{waitUntil:'networkidle',timeout:60000})
   await expect(page.getByRole('checkbox').nth(2)).toBeVisible()
   await page.getByRole('checkbox').nth(2).uncheck()
   for(const format of ['PDF','ZIP']){
    const button=page.getByRole('button',{name:format==='PDF'?/PDF.*summary/i:/ZIP/i}).first()
    fail=true;const before=downloads;await button.click()
    await expect(page.getByText('The export could not include every selected file.',{exact:false}).last()).toBeVisible()
    await expect(button).toBeEnabled();assert.equal(downloads,before)
    fail=false;const downloaded=page.waitForEvent('download');await button.click();const file=await downloaded
    assert.equal(await file.failure(),null)
    assert.equal(downloads,before+1)
    cases.push({role,width,format,incompleteDownloadPrevented:true,retryDownloaded:true});console.log('PASS combined export',role,width,format)
   }
   await page.screenshot({path:`../amida/review/implementation-combined-export-${role}-${width}-20261204.png`})
  }
  await context.close();await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-combined-export-browser-20261204.json',JSON.stringify({localOnly:true,controlledResponses:true,actualNavigationAndDownloads:true,realStorageNotTested:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
