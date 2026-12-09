import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1]||'free';assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true});const evidence=[]
 try{
 const context=await browser.newContext();await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 const page=await context.newPage();page.setDefaultTimeout(30000)
 for(const width of [390,1440]){
  const period="year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()))";
  const before=sql(`SELECT invoice_count FROM public.usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  const attempts:any[]=[];let savedId='';let serverError=''
  await page.route('**/rest/v1/rpc/create_invoice_with_lines',async route=>{
   attempts.push(route.request().postDataJSON())
   if(attempts.length===1){const response=await route.fetch();if(!response.ok()){serverError=await response.text();await route.fulfill({response});return}savedId=await response.json();await route.abort('failed')}
   else await route.continue()
  })
  try{
   console.log('OPEN',role,width)
   await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/finance',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'New invoice',exact:true}).click()
   const dialog=page.getByRole('dialog');await dialog.getByRole('combobox').first().click();await page.getByRole('option').first().click()
   await dialog.getByPlaceholder('Description',{exact:true}).fill('TEST browser atomic retry')
   await dialog.getByPlaceholder('Amount',{exact:true}).fill('123')
   await dialog.getByRole('button',{name:'Create invoice',exact:true}).click()
   await expect.poll(()=>attempts.length).toBe(1)
   await expect.poll(()=>savedId||serverError).not.toBe('');assert.equal(serverError,'')
   await expect(dialog.getByRole('button',{name:'Retry save',exact:true})).toBeEnabled()
   await expect(dialog.getByPlaceholder('Description',{exact:true})).toBeDisabled()
   page.once('dialog',async d=>{assert.equal(d.type(),'beforeunload');await d.accept()})
   await page.reload({waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'New invoice',exact:true}).click()
   await page.getByRole('dialog').getByText('Resume invoice save',{exact:true}).waitFor()
   await page.getByRole('dialog').getByRole('button',{name:'Retry save',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'})
   assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);assert.match(savedId,/^[0-9a-f-]{36}$/)
   assert.equal(sql(`SELECT count(*) FROM public.invoice_lines WHERE invoice_id='${savedId}'`),'1')
   assert.equal(sql(`SELECT total FROM public.invoices WHERE id='${savedId}'`),'123.00')
   assert.equal(Number(sql(`SELECT invoice_count FROM public.usage_tracking WHERE user_id='${account.id}' AND ${period}`)),Number(before||0)+1)
   evidence.push({role,width,realSave:true,lostResponseThenSamePayloadRetry:true,reloadRecoveredExactAttempt:true,oneInvoiceOneUsageIncrement:true});console.log('PASS',role,width)
  }finally{
   await page.unroute('**/rest/v1/rpc/create_invoice_with_lines')
   const key=attempts[0]?.p_request_id
   if(key){assert.match(key,/^[0-9a-f-]{36}$/);sql(`BEGIN; CREATE TEMP TABLE test_gigs AS SELECT gig_id FROM public.invoice_gigs WHERE invoice_id IN(SELECT invoice_id FROM public.invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'); DELETE FROM public.invoices WHERE id IN(SELECT invoice_id FROM public.invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'); DELETE FROM public.invoice_creation_requests WHERE user_id='${account.id}' AND request_id='${key}'; ${attempts[0].p_gig_ids.length===0?`DELETE FROM public.gigs WHERE id IN(SELECT gig_id FROM test_gigs) AND user_id='${account.id}';`:''} COMMIT;`)}
   sql(before?`UPDATE public.usage_tracking SET invoice_count=${Number(before)} WHERE user_id='${account.id}' AND ${period}`:`DELETE FROM public.usage_tracking WHERE user_id='${account.id}' AND ${period}`)
  }
 }
 fs.writeFileSync(`../amida/review/implementation-invoice-reload-browser-${role}-20261204.json`,JSON.stringify({localOnly:true,testDataAndUsageRestored:true,cases:evidence},null,2))
 }finally{await browser.close();await auth.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
