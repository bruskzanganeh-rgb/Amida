import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const a=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).owner
 const jar=new Map<string,string>(),auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:a.email,password:a.password})).error)
 const expenses=process.argv.includes('--expenses')
 const targets=process.argv.includes('--targets')||expenses,tabs=process.argv.includes('--tabs')
 const report=expenses?'implementation-expense-touch-20261205.json':tabs?'implementation-tab-alignment-20261205.json':targets?'implementation-touch-targets-20261205.json':'implementation-layout-controls-20261205.json'
 const browser=await chromium.launch({headless:true}),cases=[]
 try{
 const context=await browser.newContext();await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
 const page=await context.newPage()
 for(const width of (targets||tabs?[320,390,1440]:[390,1440]))for(const path of (expenses?['expenses']:tabs?['gigs']:targets?['dashboard','gigs','calendar','finance']:['dashboard','gigs','calendar','finance','expenses','documents','settings'])){
  await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/'+path,{waitUntil:'domcontentloaded',timeout:60000})
  await expect(page.locator('main')).toBeVisible({timeout:30000})
  await expect(page.getByText(/^business$/i).first()).toBeVisible({timeout:30000}).catch(async e=>{await page.screenshot({path:'../amida/review/touch-readiness-failure-20261205.png'});console.log('READINESS',path,width,await page.locator('header').innerText().catch(()=>''));throw e})
  await expect(page.locator('main .animate-pulse:visible')).toHaveCount(0,{timeout:30000})
  await page.waitForFunction(()=> (document.querySelector('main')?.textContent?.length||0)>80,undefined,{timeout:30000})
  const measurements=await page.locator('main').evaluate(el=>({overflow:document.documentElement.scrollWidth>innerWidth,mainOverflow:el.scrollWidth>el.clientWidth,textLength:el.textContent?.length||0,buttons:[...el.querySelectorAll('button')].map(e=>{const r=e.getBoundingClientRect();return {text:(e.textContent||e.getAttribute('aria-label')||e.title).trim().slice(0,90),width:r.width,height:r.height,visible:r.width>0&&r.height>0,disabled:e.disabled}}).filter(e=>e.visible)}))
  if(tabs){
   const strip=page.locator('main [data-slot="tabs-list"]').first()
   const first=strip.locator('[role=tab]').first(),last=strip.locator('[role=tab]').last()
   const left=await strip.boundingBox(),item=await first.boundingBox()
   assert.ok(left&&item&&item.x>=left.x, 'First tab is not clipped')
   await last.focus();await expect(last).toBeFocused();await first.focus()
  }
  if(targets && width<768){
   const controls=await page.locator('main :is(button,a).min-h-11, main .amida-primary-create, main .amida-calendar-controls button, main button.h-11').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0).map(r=>({height:r.height,width:r.width})))
   assert.ok(controls.length>0,`${path} has target controls`);assert.ok(controls.every(r=>r.height>=44),`${path} minimum44px: ${JSON.stringify(controls)}`);assert.equal(measurements.overflow,false);assert.equal(measurements.mainOverflow,false)
  }
  await page.screenshot({path:`../amida/review/${expenses?'expense-touch':tabs?'tab-alignment':targets?'touch-targets':'layout-controls'}-${path}-${width}-20261205.png`,fullPage:true})
  if(expenses){
   await page.getByRole('button',{name:'Upload receipt',exact:true}).first().click()
   await expect(page.getByRole('dialog')).toBeVisible()
   await expect(page.getByRole('dialog').getByRole('heading',{name:'Upload receipt',exact:true})).toBeVisible()
   await page.keyboard.press('Escape')
   await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  cases.push({path,width,...measurements});fs.writeFileSync('../amida/review/'+report,JSON.stringify({localOnly:true,readOnly:true,account:'Business owner',cases},null,2));console.log('AUDITED',path,width,'overflow',measurements.overflow,'buttons',measurements.buttons.length)
 }
 }finally{await browser.close();await auth.auth.signOut({scope:'local'})}
 fs.writeFileSync('../amida/review/'+report,JSON.stringify({localOnly:true,readOnly:true,account:'Business owner',cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
