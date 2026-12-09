import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { chromium } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'

async function main() {
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const label=process.argv.find(arg=>arg.startsWith('--label='))?.slice(8)||'framework-next165'
 assert.match(label,/^[a-z0-9-]+$/)
 const port=process.argv.find(arg=>arg.startsWith('--port='))?.slice(7)||'3103';assert.ok(['3102','3103'].includes(port))
 const smoke=process.argv.includes('--smoke')
 const routes=smoke?['/finance','/settings?tab=account']:['/dashboard','/gigs','/finance','/expenses','/documents','/calendar','/settings?tab=account']
 const base=`http://127.0.0.1:${port}`, out=path.resolve('../amida/review'), cases:unknown[]=[]
 const browser=await chromium.launch({headless:true})
 try { for(const role of (smoke?['free','member']:['free','pro','owner','member'])) {
  const jar=new Map<string,string>(), account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:base,sameSite:'Lax' as const})))
  try { const page=await context.newPage(); const errors:string[]=[]
   page.on('pageerror',error=>errors.push(error.message.slice(0,200)))
   for(const width of [390,1440]) { await page.setViewportSize({width,height:900})
    for(const route of routes) {
     const failed:string[]=[]; const listener=(response:any)=>{if(response.status()>=500)failed.push(new URL(response.url()).pathname+':'+response.status())}
     page.on('response',listener)
     const response=await page.goto(base+route,{waitUntil:'networkidle',timeout:60000})
     assert.equal(response?.status(),200,`${role} ${route} HTTP`)
     assert.equal(new URL(page.url()).pathname,route.split('?')[0],'Must remain authenticated')
     assert.equal(await page.locator('main').count()>0,true,'App content rendered')
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${role} ${route} overflow`)
     assert.deepEqual(errors,[],'No uncaught browser error')
     assert.deepEqual(failed,[],'No server errors')
     const screenshot=`${label}-${role}-${route.split('?')[0].slice(1)}-${width}.png`
     await page.screenshot({path:path.join(out,screenshot),fullPage:true})
     cases.push({role,width,route,http:200,authenticated:true,noOverflow:true,noPageErrors:true,noServerErrors:true,screenshot})
     page.off('response',listener)
    }
   }
  } finally {await context.close();await auth.auth.signOut({scope:'local'})}
  console.log(`PASS ${role}: ${routes.length} pages at mobile and desktop widths`)
 } } finally {await browser.close()}
 fs.writeFileSync(path.join(out,`implementation-${label}-browser-20261204.json`),JSON.stringify({framework:'16.5.0',localOnly:true,readOnly:true,cases,limitations:['Read/render smoke check, not all interactions','Stripe/AI service keys deliberately absent','Screenshots require visual review']},null,2)+'\n')
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
