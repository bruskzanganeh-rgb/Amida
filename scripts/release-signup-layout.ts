import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
async function main(){
 const locale=process.argv.includes('--sv')?'sv':'en',before=process.argv.includes('--before'),browser=await chromium.launch(),cases=[]
 try{for(const scenario of ['normal','invite','invalid'])for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage()
  await context.addCookies([{name:'NEXT_LOCALE',value:locale,url:'http://127.0.0.1:3102'}])
  await page.route('**/api/invitations/validate',route=>route.fulfill({json:scenario==='invite'?{valid:true,company_name:'TEST Stockholm Musicians Collective'}:{valid:false,reason:'expired'}}))
  await page.route('**/api/auth/setup',()=>{throw Error('Layout test must not create accounts')})
  await page.goto('http://127.0.0.1:3102/signup'+(scenario==='normal'?'':'?invite=layout-fixture'),{waitUntil:'networkidle'})
  await expect(page.locator('#email')).toBeVisible()
  await page.screenshot({path:`../amida/review/signup-${locale==='sv'?'sv-':''}${before?'before':'after'}-${scenario}-${width}-20261205.png`,fullPage:true})
  if(!before){
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   for(const selector of ['#email','#password','button[type=submit]']){const box=await page.locator(selector).boundingBox();assert.ok(box&&box.height>=44,selector)}
   await expect(page.locator('a[href="/terms"]')).toBeVisible();await expect(page.locator('a[href="/privacy"]')).toBeVisible()
   await expect(page.locator('button[type=submit]')).toBeDisabled();await page.locator('input[type=checkbox]').check();await expect(page.locator('button[type=submit]')).toBeEnabled()
   await expect(page.locator('#invitationCode')).toHaveCount(scenario==='invite'?0:1)
   await expect(page.locator('#companyName')).toHaveCount(scenario==='invite'?0:1)
   if(scenario==='invite')await expect(page.getByText('TEST Stockholm Musicians Collective',{exact:false})).toBeVisible()
   if(scenario==='invalid')await expect(page.getByRole('alert').filter({hasText:locale==='sv'?'Denna inbjudan har gått ut':'This invitation has expired'})).toBeVisible()
  }
  cases.push({locale,scenario,width,before});await context.close();console.log('PASS signup layout',scenario,width)
 }}finally{await browser.close()}
 fs.writeFileSync(`../amida/review/implementation-signup-layout-${locale==='sv'?'sv-':''}${before?'before':'after'}-20261205.json`,JSON.stringify({cases,inviteValidationReadMocked:true,noAccountCreated:true,noSubmission:true},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
