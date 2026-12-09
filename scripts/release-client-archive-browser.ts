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
 const number=Number(sql(`SELECT coalesce(max(invoice_number),0)+100 FROM invoices WHERE company_id='${company}'`))
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 const login=await auth.auth.signInWithPassword({email:account.email,password:account.password});if(login.error)throw new Error(`Local test sign-in: ${login.error.status} ${login.error.code} ${login.error.message}`)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${c}','${name}','${account.id}','${company}'),('${activeClient}','${activeName}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${g}','TEST archive type',25,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id) VALUES('${g}','${c}','${g}','2026-12-10',100,'accepted','${account.id}','${company}'); INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,currency,user_id,company_id) VALUES('${i}','${c}',${number},'2026-12-04','2027-01-03',100,25,25,125,'SEK','${account.id}','${company}'); COMMIT;`)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const clientFixtureId=c;const page=await context.newPage();page.setDefaultTimeout(20000)
  page.on('response',async r=>{if(r.url().includes('/rest/v1/clients?')){try{const data=await r.json();console.log('CLIENT RESPONSE',r.status(),Array.isArray(data)?data.filter(c=>c.id===clientFixtureId).map(c=>({id:c.id,archived_at:c.archived_at})): {id:data.id,archived_at:data.archived_at,code:data.code})}catch{}}});
  page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.on('request',r=>{if(r.url().includes('/api/gigs/draft'))console.log('DRAFT REQUEST',r.method())});
  page.on('response',r=>{if(r.url().includes('/api/gigs/draft'))console.log('DRAFT',r.status(),r.request().method())});
  const go=async(path:string)=>{console.log('OPEN',path);await page.goto('http://127.0.0.1:3102'+path,{waitUntil:'domcontentloaded',timeout:60000});await expect(page.getByRole('button').filter({has:page.getByText(companyName,{exact:true})})).toBeVisible({timeout:60000})}
  const filter=async(state:string)=>{await page.getByRole('combobox',{name:'Client status',exact:true}).click();await page.getByRole('option',{name:new RegExp('^'+state+' \\(')}).click()}
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900});await go('/finance?tab=clients')
   const archive=page.getByRole('button',{name:'Archive client '+name,exact:true}).filter({visible:true})
   await expect(archive).toBeVisible({timeout:60000});await archive.click()
   await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click()
   assert.equal(sql(`SELECT archived_at IS NULL FROM clients WHERE id='${c}'`),'t')
   await archive.click();await page.getByRole('alertdialog').getByRole('button',{name:'Archive',exact:true}).click()
   await expect(archive).toHaveCount(0)
   await expect.poll(()=>sql(`SELECT archived_at IS NOT NULL FROM clients WHERE id='${c}'`)).toBe('t')
   await filter('Archived')
   await expect(page.getByRole('button',{name:'Restore client '+name,exact:true}).filter({visible:true})).toBeVisible()
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/implementation-client-archive-${role}-${width}-20261204.png`})
   await page.getByRole('link',{name,exact:true}).filter({visible:true}).click()
   await expect(page.getByRole('heading',{name:new RegExp(name)})).toBeVisible({timeout:60000})
   await expect(page.getByText('#'+number,{exact:true})).toBeVisible()
   await go('/finance')
   await page.locator('span:visible,td:visible').filter({hasText:new RegExp(`^#${number}$`)}).click()
   let dialog=page.getByRole('dialog');await expect(dialog.getByRole('combobox',{name:'Customer',exact:true})).toContainText(name)
   await dialog.getByRole('combobox',{name:'Customer',exact:true}).click();await expect(page.getByRole('option',{name,exact:true})).toBeVisible();await page.keyboard.press('Escape')
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   await page.getByRole('button',{name:'New invoice',exact:true}).click();dialog=page.getByRole('dialog')
   await dialog.getByRole('combobox').first().click();await expect(page.getByRole('option',{name:activeName,exact:true})).toBeVisible();await expect(page.getByRole('option',{name,exact:true})).toHaveCount(0);await page.keyboard.press('Escape')
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   await go('/dashboard');await expect(page.locator('section').first()).toHaveCSS('opacity','1',{timeout:60000})
   const created=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft')&&r.request().method()==='POST',{timeout:60000}).catch(()=>null)
   await page.getByRole('button',{name:'New event',exact:true}).click();await page.screenshot({path:'../amida/review/archive-new-gig-diagnostic.png'});console.log('DIALOG COUNT',await page.getByRole('dialog').count());const draft=await created;assert.ok(draft,'Draft response missing');assert.equal(draft.ok(),true);drafts.push((await draft.json()).id)
   dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();if(width<1024)await dialog.getByRole('button',{name:'Next',exact:true}).click();await dialog.getByRole('combobox',{name:'Client',exact:true}).click()
   await expect(page.getByRole('option',{name:activeName,exact:true})).toBeVisible();await expect(page.getByRole('option',{name,exact:true})).toHaveCount(0);await page.keyboard.press('Escape');await page.keyboard.press('Escape')
   await expect(dialog).toHaveCount(0)
   await go('/gigs')
   const row=page.locator(width<1024?'div.cursor-pointer:visible':'tr:visible').filter({hasText:name})
   await expect(row).toHaveCount(1);if(width<1024){await row.getByTitle('Edit event',{exact:true}).click()}else{await row.getByTitle('More',{exact:true}).click();await page.getByRole('menuitem',{name:'Edit event',exact:true}).click()}dialog=page.getByRole('dialog')
   if(width<1024)await dialog.getByRole('button',{name:'Next',exact:true}).click();await expect(dialog.getByRole('combobox',{name:'Client',exact:true})).toContainText(name)
   await dialog.getByRole('combobox',{name:'Client',exact:true}).click();await expect(page.getByRole('option',{name,exact:true})).toBeVisible();await page.keyboard.press('Escape');await page.keyboard.press('Escape')
   await expect(dialog).toHaveCount(0)
   await go('/finance?tab=clients');await filter('Archived')
   await page.getByRole('button',{name:'Restore client '+name,exact:true}).filter({visible:true}).click()
   await filter('Active');await expect(archive).toBeVisible()
   assert.equal(sql(`SELECT archived_at IS NULL FROM clients WHERE id='${c}'`),'t')
   assert.equal(sql(`SELECT count(*) FROM invoices WHERE id='${i}' AND client_id='${c}' AND total=125`),'1')
   assert.equal(sql(`SELECT count(*) FROM gigs WHERE id='${g}' AND client_id='${c}' AND fee=100`),'1')
   await go('/finance');await page.getByRole('button',{name:'New invoice',exact:true}).click();dialog=page.getByRole('dialog')
   await dialog.getByRole('combobox').first().click();console.log('RESTORE OPTIONS',await page.getByRole('option').allTextContents());await expect(page.getByRole('option',{name,exact:true})).toBeVisible();await page.keyboard.press('Escape');await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   evidence.push({role,width,cancelArchivePreservesActive:true,archiveAndRestore:true,historyAccessible:true,existingInvoiceAndGigKeepClient:true,newInvoiceAndGigOmitArchived:true,activeClientVisibleInSameLoadedMenus:true,restoredClientSelectable:true,idsAndAmountsPreserved:true,noHorizontalOverflow:true})
   fs.writeFileSync(`../amida/review/implementation-client-archive-browser-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence},null,2));console.log('PASS archive UI',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-client-archive-browser-${role}-20261204.json`,JSON.stringify({localOnly:true,cases:evidence},null,2))
 }catch(error){
  const failedPage=browser.contexts()[0]?.pages()[0];if(failedPage){await failedPage.screenshot({path:`../amida/review/archive-failure-${role}.png`});console.log('FAILED URL',failedPage.url());console.log('FAILED VIEW',(await failedPage.locator('body').innerText()).slice(0,5000))}throw error
 }finally{
  for(const draft of drafts)if(/^[0-9a-f-]{36}$/.test(draft))sql(`DELETE FROM gigs WHERE id='${draft}'`)
  sql(`DELETE FROM invoices WHERE id='${i}'; DELETE FROM gigs WHERE id='${g}'; DELETE FROM gig_types WHERE id='${g}'; DELETE FROM clients WHERE id IN ('${c}','${activeClient}')`)
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
