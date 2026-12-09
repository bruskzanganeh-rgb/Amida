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
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/calendar',{waitUntil:'networkidle',timeout:60000})
   await page.getByText('December 2026',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Next',exact:true}).click()
   await page.getByText('January 2027',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Previous',exact:true}).click()
   await page.getByText('December 2026',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Year',exact:true}).click()
   await page.getByText('December',{exact:true}).waitFor()
   await page.getByText('December',{exact:true}).click()
   await page.getByText('December 2026',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Me',exact:true}).click()
   await page.getByText('TEST Business member gig',{exact:true}).filter({visible:true}).waitFor()
   assert.equal(await page.getByText('TEST Business owner gig',{exact:true}).filter({visible:true}).count(),0)
   await page.getByRole('button',{name:'All',exact:true}).last().click()
   await page.getByText('TEST Business owner gig',{exact:true}).filter({visible:true}).waitFor()
   evidence.push({width,nextPreviousYearMonth:true,memberFilter:true})
   console.log('PASS',width,'month/year navigation and Business member filter')
  }
  fs.writeFileSync('../amida/review/implementation-calendar-controls-20261204.json',JSON.stringify({localOnly:true,role,cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
