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
 const jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true}),evidence=[]
 try{
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000)
  for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/settings?tab=calendar',{waitUntil:'networkidle',timeout:60000})
   await expect(page.getByText('Local preview',{exact:true})).toBeVisible()
   await page.evaluate("window.__copied='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async function(value){window.__copied=value}}})")
   for(const kind of role==='free'?['personal']:['personal','shared']){
    const selector='#'+kind+'-calendar-url',label=kind==='personal'?'Copy personal calendar link':'Copy team calendar link'
    const value=await page.locator(selector).inputValue();assert.ok(value.includes('/api/calendar/feed?'))
    await page.getByRole('button',{name:label,exact:true}).click()
    assert.equal(await page.evaluate(()=>(window as any).__copied),value)
   }
   await page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async function(){throw new Error('TEST blocked clipboard')}}})")
   await page.getByRole('button',{name:'Copy personal calendar link',exact:true}).click()
   await expect(page.getByText('Could not copy to clipboard',{exact:true})).toBeVisible()
   await page.screenshot({path:`../amida/review/calendar-settings-${role}-${width}.png`,fullPage:true,mask:[page.locator('#personal-calendar-url'),page.locator('#shared-calendar-url')]})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   evidence.push({role,width,localWarning:true,correctClipboardContent:true,clipboardFailureShown:true,noOverflow:true,tokenMasked:true})
   console.log('PASS calendar controls',role,width)
  }
  fs.writeFileSync(`../amida/review/implementation-calendar-controls-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
