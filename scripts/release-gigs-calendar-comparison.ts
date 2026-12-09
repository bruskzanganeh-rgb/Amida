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
  for(const [name,width,height] of [['mobile',390,844],['desktop',1440,1000]] as const){
   await page.setViewportSize({width,height})
   for(const [version,port] of [['today',3103],['new',3102]] as const){
    for(const route of ['gigs','calendar']){
     await page.goto(`http://127.0.0.1:${port}/${route}`,{waitUntil:'domcontentloaded',timeout:60000})
     await page.getByText('TEST Business member gig',{exact:true}).filter({visible:true}).first().waitFor({state:'visible'})
     await page.screenshot({path:`../amida/review/implementation-${route}-compare-${version}-${name}-20261204.png`})
     const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
     evidence.push({route,version,width,horizontalOverflow:overflow})
     console.log('CAPTURE',route,version,name,'horizontalOverflow',overflow)
    }
   }
  }
  fs.writeFileSync('../amida/review/implementation-gigs-calendar-comparison-20261204.json',JSON.stringify({localOnly:true,sameDatabase:true,role,cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
