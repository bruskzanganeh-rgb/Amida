import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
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
  const evidence=[]
  await page.route('**/rest/v1/expenses*',route=>route.fulfill({json:[{date:'2026-12-01',amount:100,currency:'SEK',attachment_url:null},{date:'2026-12-01',amount:30,currency:'EUR',attachment_url:null},{date:'2026-12-01',amount:-10,currency:'EUR',attachment_url:null}]}))
  await page.route('**/rest/v1/invoices*',route=>route.fulfill({json:[{id:'test',invoice_date:'2026-12-01',total:50,currency:'USD',status:'paid'}]}))
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/documents?tab=export',{waitUntil:'domcontentloaded',timeout:60000})
   await page.getByText('20 EUR · 100 SEK',{exact:true}).waitFor()
   await page.getByText('50 USD',{exact:true}).waitFor()
   await page.getByText('20 EUR · 100 SEK',{exact:true}).scrollIntoViewIfNeeded()
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-export-currency-${width}-20261204.png`})
   evidence.push({width,separateExpenseAndInvoiceCurrencies:true})
   console.log('PASS',width,'expense EUR/SEK separated; invoice USD retained')
  }
  fs.writeFileSync('../amida/review/implementation-export-currency-20261204.json',JSON.stringify({scope:'Read fixtures only; export files not generated. No account data modified.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
