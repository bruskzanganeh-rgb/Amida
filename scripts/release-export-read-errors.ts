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
  let failing=''
  for(const table of ['expenses','invoices','company_documents']) await page.route(`**/rest/v1/${table}*`,route=>{
   if(failing===table) return route.fulfill({status:503,json:{message:'Injected local read failure'}})
   const rows=table==='expenses'?[{date:'2026-12-01',amount:100,currency:'SEK',attachment_url:null}]:[]
   return route.fulfill({json:rows})
  })
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   for(const table of ['expenses','invoices','company_documents']){
    failing=table
    await page.goto(origin+'/documents?tab=export',{waitUntil:'domcontentloaded',timeout:60000})
    const alert=page.getByRole('alert').filter({hasText:'Could not load all export data'})
    await alert.waitFor()
    assert.equal(await page.getByText('No data to export',{exact:true}).count(),0)
    assert.equal(await page.getByRole('button',{name:/PDF.*Summary/}).count(),0)
    failing=''
    await alert.getByRole('button',{name:'Try again',exact:true}).click()
    await page.getByText('100 SEK',{exact:true}).waitFor()
    await alert.waitFor({state:'hidden'})
    evidence.push({width,failedSource:table,errorInsteadOfEmpty:true,retryRecovered:true})
    console.log('PASS',width,table,'failure visible, export withheld, retry recovers')
   }
  }
  fs.writeFileSync('../amida/review/implementation-export-read-errors-20261204.json',JSON.stringify({scope:'Read fixtures only; export files not generated. No account data modified.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
