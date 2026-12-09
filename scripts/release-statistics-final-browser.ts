import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:25000})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const role of ['free','owner','member']){
  const jar=new Map<string,string>(),account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage()
  try{for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/finance?tab=analytics',{waitUntil:'domcontentloaded',timeout:60000})
   const running=page.getByRole('checkbox',{name:'Running total',exact:true})
   await expect(running).toBeChecked({timeout:60000})
   await running.focus();await page.keyboard.press('Space');await expect(running).not.toBeChecked()
   await page.getByRole('combobox').first().click();await page.getByRole('option',{name:'All years',exact:true}).click()
   await expect(page.getByRole('button',{name:'Compare years',exact:true})).toBeVisible()
   await page.getByRole('button',{name:'Compare years',exact:true}).click()
   await expect(running).toHaveCount(0)
   await expect(page.getByRole('button',{name:'Compare years',exact:true})).toHaveAttribute('aria-pressed','true')
   await page.screenshot({path:`../amida/review/statistics-final-compare-${role}-${width}-20261205.png`,fullPage:true,animations:'disabled'})
   await page.getByRole('button',{name:'Timeline',exact:true}).click();await expect(running).not.toBeChecked()
   await running.check();await expect(running).toBeChecked()
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/statistics-final-timeline-${role}-${width}-20261205.png`,fullPage:true,animations:'disabled'})
   cases.push({role,width,keyboardToggle:true,preservedAcrossComparison:true,noHorizontalOverflow:true});console.log('PASS controls',role,width)

  }}finally{await context.close();await auth.auth.signOut({scope:'local'})}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-statistics-final-browser-20261205.json',JSON.stringify({localOnly:true,readOnly:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
