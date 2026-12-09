import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'free'
 assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true})
 try{
  const context=await browser.newContext({reducedMotion:"reduce"})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  const page=await context.newPage()
  page.setDefaultTimeout(30000)
  const evidence=[]
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   console.log('OPEN',width)
   await page.goto(origin+'/dashboard',{waitUntil:'domcontentloaded',timeout:60000})
   await expect(page.locator('section').first()).toHaveCSS('opacity','1',{timeout:60000})
   await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
   await page.locator('#receipt-file').setInputFiles({name:'local-review.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')})
   await page.getByRole('button',{name:'Manual entry',exact:true}).click()
   const dialog=page.getByRole('dialog')
   await dialog.getByText('Paid with your own money and to be reimbursed by the business',{exact:true}).waitFor()
   await page.locator('#supplier').fill('TEST conversion')
   await page.locator('#date').fill('2026-12-01');await page.locator('#amount').fill('30')
   await dialog.getByRole('combobox').filter({hasText:'SEK'}).click();await page.getByRole('option',{name:'EUR',exact:true}).click()
   let fail=true, saves=0, payload=''
   const cacheDates:string[]=[]
   await page.route('**/rest/v1/exchange_rates*',r=>{const date=new URL(r.request().url()).searchParams.get('date')||'';cacheDates.push(date);return r.fulfill({status:200,contentType:'application/json',body:date.startsWith('lte.')?JSON.stringify({rate:7.5,date:'2020-01-01'}):'null'})})
   await page.route('**/api/exchange-rate?*',r=>r.fulfill({status:fail?503:200,contentType:'application/json',body:JSON.stringify(fail?{error:'TEST unavailable'}:{rate:11})}))
   await page.route('**/api/expenses/create-with-receipt',async r=>{saves++;payload=r.request().postData()||'';await r.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'TEST upload deliberately blocked'})})})
   await dialog.getByRole('button',{name:'Save expense',exact:true}).click()
   await expect(dialog.getByText('Could not convert EUR to SEK. Nothing was saved. Your receipt and entries are still here; try saving again.',{exact:true})).toBeVisible()
   assert.ok(cacheDates.length>=2);assert.ok(cacheDates.every(d=>d==='eq.2026-12-01'));assert.equal(saves,0);await expect(page.locator('#amount')).toHaveValue('30');await expect(page.locator('#supplier')).toHaveValue('TEST conversion')
   await page.screenshot({path:`../amida/review/implementation-stale-rate-guard-${role}-${width}-20261204.png`})
   fail=false;await dialog.getByRole('button',{name:'Save expense',exact:true}).click()
   await expect(dialog.getByText('TEST upload deliberately blocked',{exact:true})).toBeVisible()
   assert.equal(saves,1);assert.match(payload,/name="amount_base"\r?\n\r?\n330/)
   await page.keyboard.press('Escape');await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();await dialog.waitFor({state:'hidden'})
   await page.unroute('**/rest/v1/exchange_rates*');await page.unroute('**/api/exchange-rate?*');await page.unroute('**/api/expenses/create-with-receipt')
   evidence.push({role,width,oldHistoricalRateNotUsed:true,exactRequestedDateOnly:true,rateFailurePreventsUpload:true,formPreserved:true,retryConvertedAmount:330,noRealUpload:true});console.log('PASS conversion',role,width)

  }
  fs.writeFileSync(`../amida/review/implementation-stale-rate-guard-${role}-20261204.json`,JSON.stringify({scope:'Controlled conversion failure/recovery. Upload intercepted; no real service/file test. Not D1.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
