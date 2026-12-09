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
 const companyName=sql(`SELECT company_name FROM companies WHERE id='${company}'`)
 const typeId=randomUUID(),gigA=randomUUID(),gigB=randomUUID();const a=randomUUID(),b=randomUUID(),nameA='TEST guard A '+a.slice(0,8),nameB='TEST guard B '+b.slice(0,8)
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 const login=await auth.auth.signInWithPassword({email:account.email,password:account.password});assert.ifError(login.error)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
  sql(`INSERT INTO clients(id,name,reference_person,user_id,company_id) VALUES('${a}','${nameA}','Reference A','${account.id}','${company}'),('${b}','${nameB}','Reference B','${account.id}','${company}')`)
  sql(`INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${typeId}','TEST guard type',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,project_name,user_id,company_id) VALUES('${gigA}','${a}','${typeId}','2026-12-01',100,'completed','Guard gig A','${account.id}','${company}'),('${gigB}','${b}','${typeId}','2026-12-02',200,'completed','Guard gig B','${account.id}','${company}')`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  const open=async()=>{await page.getByRole('button',{name:'New invoice',exact:true}).click();await expect(page.getByRole('dialog').getByRole('combobox',{name:'Customer',exact:true})).toBeEnabled()}
  const choose=async(name:string)=>{await page.getByRole('dialog').getByRole('combobox',{name:'Customer',exact:true}).click();await page.getByRole('option',{name,exact:true}).click()}
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
   await expect(page.getByRole('button').filter({has:page.getByText(companyName,{exact:true})})).toBeVisible({timeout:60000});await expect(page.locator('section').first()).toHaveCSS('opacity','1',{timeout:60000})
   await page.locator('a[href="/finance"]:visible').first().click();await page.waitForURL('**/finance',{timeout:60000,waitUntil:'domcontentloaded'})
   await open();const dialog=page.getByRole('dialog')
   let release!:()=>void,started!:()=>void,finished!:()=>void
   const held=new Promise<void>(r=>release=r),arrived=new Promise<void>(r=>started=r),done=new Promise<void>(r=>finished=r)
   let delay=true,fail=false
   await page.route('**/rest/v1/gigs?*',async route=>{
    const url=new URL(route.request().url());if(url.searchParams.get('client_id')!==`eq.${a}`){await route.continue();return}
    if(delay){delay=false;started();await held;await route.continue();finished();return}
    if(fail){fail=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'TEST unavailable'})});return}
    await route.continue()
   })
   await choose(nameA);await arrived;await choose(nameB);await page.getByRole('alertdialog').getByRole('button',{name:'Change customer',exact:true}).click()
   await expect(dialog.getByText('TEST guard type - Guard gig B',{exact:true})).toBeVisible();const oldResponse=page.waitForResponse(r=>new URL(r.url()).searchParams.get('client_id')===`eq.${a}`&&r.url().includes('/rest/v1/gigs?'));release();await (await oldResponse).finished();await done;await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
   await expect(dialog.getByText('TEST guard type - Guard gig B',{exact:true})).toBeVisible();await expect(dialog.getByText('TEST guard type - Guard gig A',{exact:true})).toHaveCount(0)
   fail=true;await choose(nameA);await page.getByRole('alertdialog').getByRole('button',{name:'Change customer',exact:true}).click()
   await expect(dialog.getByRole('alert')).toContainText('could not load');await dialog.getByRole('button',{name:'Retry',exact:true}).click()
   await expect(dialog.getByText('TEST guard type - Guard gig A',{exact:true})).toBeVisible();await expect(dialog.getByRole('alert')).toHaveCount(0)
   await page.unroute('**/rest/v1/gigs?*')
   await dialog.getByPlaceholder('Description',{exact:true}).first().fill('Keep this row');await dialog.getByPlaceholder('Amount',{exact:true}).first().fill('120');await dialog.locator('textarea').fill('Keep this message')
   await choose(nameB);await expect(page.getByRole('alertdialog')).toHaveCSS('opacity','1');await page.screenshot({path:`../amida/review/implementation-invoice-client-change-${role}-${width}-20261204.png`});await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click()
   await expect(dialog.getByRole('combobox',{name:'Customer',exact:true})).toContainText(nameA);await expect(dialog.getByPlaceholder('Amount',{exact:true}).first()).toHaveValue('120');await expect(dialog.locator('textarea')).toHaveValue('Keep this message')
   await choose(nameB);await page.getByRole('alertdialog').getByRole('button',{name:'Change customer',exact:true}).click()
   await expect(dialog.getByRole('combobox',{name:'Customer',exact:true})).toContainText(nameB);await expect(dialog.getByPlaceholder('Description',{exact:true}).first()).toHaveValue('');await expect(dialog.getByPlaceholder('Amount',{exact:true}).first()).toHaveValue('');await expect(dialog.locator('textarea')).toHaveValue('Keep this message')
   await dialog.getByPlaceholder('Description',{exact:true}).first().fill('Still here');await dialog.getByPlaceholder('Amount',{exact:true}).first().fill('240')
   await page.keyboard.press('Escape');await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();await expect(dialog.getByPlaceholder('Amount',{exact:true}).first()).toHaveValue('240')
   let warned=false;page.once('dialog',async prompt=>{assert.equal(prompt.type(),'beforeunload');warned=true;await prompt.dismiss()})
   try{await page.reload({waitUntil:'domcontentloaded',timeout:10000})}catch(error){assert.equal(warned,true);assert.match(String(error),/ERR_ABORTED|aborted|page.reload: Timeout/i)}assert.equal(warned,true)
   await expect(dialog.getByPlaceholder('Amount',{exact:true}).first()).toHaveValue('240')
   assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1),false)
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();await expect(dialog).toHaveCount(0)
   await open();await expect(dialog.getByPlaceholder('Amount',{exact:true}).first()).toHaveValue('');await expect(dialog.locator('textarea')).toHaveValue('');await dialog.getByPlaceholder('Description',{exact:true}).first().fill('Navigation guard')
   await page.evaluate(()=>history.back());await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();await expect(page).toHaveURL(/\/finance$/);await expect(dialog.getByPlaceholder('Description',{exact:true}).first()).toHaveValue('Navigation guard')
   await page.evaluate(()=>history.back());await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();await expect(page).toHaveURL(/\/dashboard$/)
   assert.equal(sql(`SELECT count(*) FROM invoices WHERE client_id IN('${a}','${b}')`),'0')
   evidence.push({role,width,latePreviousCustomerResponseIgnored:true,clientGigFailureRetry:true,cancelClientChangePreservesContent:true,confirmedClientChangeClearsRowsKeepsMessage:true,keepOnEscapeAndReload:true,discardResetsReopenedForm:true,backKeepAndDiscard:true,noInvoiceCreated:true,noHorizontalOverflow:true})
   fs.writeFileSync(`../amida/review/implementation-invoice-create-guard-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence},null,2));console.log('PASS create guard',role,width)
  }
 }catch(error){const page=browser.contexts()[0]?.pages()[0];if(page){await page.screenshot({path:`../amida/review/create-guard-failure-${role}.png`});console.log((await page.locator('body').innerText()).slice(0,4000));console.log('AUTH LOCKS',await page.evaluate(()=>navigator.locks.query()))}throw error}
 finally{sql(`DELETE FROM gigs WHERE id IN('${gigA}','${gigB}'); DELETE FROM gig_types WHERE id='${typeId}'; DELETE FROM clients WHERE id IN('${a}','${b}')`);await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
