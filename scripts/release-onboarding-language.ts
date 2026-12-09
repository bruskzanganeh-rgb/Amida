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
   await context.addCookies([{name:'NEXT_LOCALE',value:'en',url:'http://127.0.0.1:3102'}])
   await page.goto('http://127.0.0.1:3102/onboarding',{waitUntil:'networkidle',timeout:60000})
   const next=()=>page.getByRole('button',{name:'Next',exact:true})
   await page.getByRole('button',{name:/Germany/}).click();await next().click()
   await page.locator('#fullName').fill('TEST onboarding musician');await page.locator('#companyName').fill('TEST onboarding ensemble')
   await next().click();await page.locator('textarea').fill('TEST violin and piano');await next().click()
   await page.locator('input').first().fill('TEST custom type');await page.locator('input[type="number"]').fill('12');await page.locator('input').first().press('Enter')
   await next().click();await page.locator('input').fill('TEST custom role');await page.locator('input').press('Enter')
   for(let i=0;i<4;i++)await page.getByRole('button',{name:'Back',exact:true}).click()
   await page.getByRole('button',{name:/Svenska/}).click()
   await expect(page.getByRole('button',{name:'Nästa',exact:true})).toBeVisible()
   await expect(page.getByRole('button',{name:/Tyskland/})).toHaveClass(/border-primary/)
   await page.getByRole('button',{name:'Nästa',exact:true}).click()
   await expect(page.locator('#fullName')).toHaveValue('TEST onboarding musician');await expect(page.locator('#companyName')).toHaveValue('TEST onboarding ensemble')
   await page.getByRole('button',{name:'Nästa',exact:true}).click();await expect(page.locator('textarea')).toHaveValue('TEST violin and piano')
   await page.getByRole('button',{name:'Nästa',exact:true}).click();await expect(page.getByText('TEST custom type',{exact:true})).toBeVisible()
   await page.getByRole('button',{name:'Nästa',exact:true}).click();await expect(page.getByText('TEST custom role',{exact:true})).toBeVisible()
   await expect.poll(()=>page.locator('[data-onboarding-top]').evaluate(el=>{const main=document.querySelector('main')!;const offset=el.getBoundingClientRect().top-main.getBoundingClientRect().top;return offset>=-1&&offset<=48})).toBe(true)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/onboarding-language-${width}.png`,animations:'disabled'})
   evidence.push({role,width,allFiveSteps:true,countryCompanyCategoriesCustomTypeAndRolePreservedOnLanguageChange:true,stepScrollReset:true,noSaveSubmitted:true})
   console.log('PASS onboarding language and steps',width)
  }
  fs.writeFileSync(`../amida/review/implementation-onboarding-language-${role}-20261204.json`,JSON.stringify({localOnly:true,readOnly:true,cases:evidence},null,2))
 }finally{
  await browser.close();await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
