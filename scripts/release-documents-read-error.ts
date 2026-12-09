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
  let fail = true
  await page.route('**/rest/v1/company_documents*',route=>route.fulfill(fail ? {status:503,json:{message:'Controlled read failure'}} : {json:[{id:'test-one',file_name:'Recovered document.pdf',file_path:'test.pdf',file_size:1024,document_date:'2026-12-01',category:'contract',description:'Read retry fixture'}]}))
  const evidence=[]
  for(const width of [390,1440]){
   fail=true
   await page.setViewportSize({width,height:900})
   await page.goto(origin+'/documents',{waitUntil:'domcontentloaded',timeout:60000})
   await page.getByRole('alert').filter({has:page.getByRole('button',{name:'Try again'})}).waitFor()
   assert.equal(await page.getByText('No documents',{exact:true}).count(),0)
   fail=false
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByText('Recovered document.pdf',{exact:true}).filter({visible:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Try again'}).count(),0)
   evidence.push({width,errorVisible:true,retryRestoresList:true})
   console.log('PASS document read error and retry',width)
  }
  fs.writeFileSync('../amida/review/implementation-documents-read-error-20261204.json',JSON.stringify({localOnly:true,controlledReadFailure:true,actualFileOperationsTested:false,cases:evidence},null,2))

 }finally{await browser.close();await client.auth.signOut({scope:"local"})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
