import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
async function main(){
 const before=process.argv.includes('--before'),browser=await chromium.launch(),cases=[]
 try{for(const locale of ['en','sv'])for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}})
  await context.addCookies([{name:'NEXT_LOCALE',value:locale,url:'http://127.0.0.1:3102'}])
  const page=await context.newPage();await page.goto('http://127.0.0.1:3102/login?error=auth',{waitUntil:'networkidle'})
  await page.screenshot({path:`../amida/review/login-${before?'before':'after'}-${locale}-${width}-20261205.png`,fullPage:true})
  if(!before){
   for(const selector of ['#email','#password','button[type=submit]']){
    const box=await page.locator(selector).boundingBox();assert.ok(box&&box.height>=44)
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await expect(page.locator('#email')).toHaveAttribute('autocomplete','email')
   await expect(page.locator('#password')).toHaveAttribute('autocomplete','current-password')
   await expect(page.locator('a[href="/signup"]')).toBeVisible()
   await page.locator('#email').fill('nonexistent-layout-test@amida.example');await page.locator('#password').fill('deliberately-wrong-password')
   await page.locator('button[type=submit]').click()
   await expect(page.getByRole('alert').filter({hasText:locale==='en'?'Wrong email or password':'Fel e-post eller lösenord'})).toBeVisible()
   await expect(page.locator('button[type=submit]')).toBeEnabled()
  }
  cases.push({locale,width,before});await context.close();console.log('PASS login layout',locale,width,before?'before':'after')
 }}finally{await browser.close()}
 fs.writeFileSync(`../amida/review/implementation-login-layout-${before?'before':'after'}-20261205.json`,JSON.stringify({cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
