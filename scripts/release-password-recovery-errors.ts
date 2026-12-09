import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
async function main(){
 const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const width of [390,1440])for(const failure of ['service','network']){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage()
  try{
   let requests=0
   await page.route('http://127.0.0.1:58321/auth/v1/recover*',async route=>{
    requests++
    if(failure==='network')await route.abort('connectionreset')
    else await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Test service unavailable'})})
   })
   await page.goto('http://127.0.0.1:3102/forgot-password',{waitUntil:'networkidle'})
   await page.locator('#email').fill('synthetic-recovery@amida.example')
   await page.getByRole('button',{name:'Send reset link',exact:true}).click()
   await expect(page.locator('form [role=alert]')).toHaveText('We could not confirm your request. Please try again.',{timeout:20000})
   await expect(page.getByRole('button',{name:'Send reset link',exact:true})).toBeEnabled()
   await expect(page.getByText('Check your email',{exact:true})).toHaveCount(0)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   await page.screenshot({path:`../amida/review/password-recovery-error-${width}-${failure}-20261205.png`,fullPage:true})
   cases.push({width,failure,requests,noFalseSuccess:true,retryAvailable:true,noHorizontalOverflow:true})
   console.log('PASS recovery failure',width,failure)
  }finally{await context.close()}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-password-recovery-errors-20261205.json',JSON.stringify({localOnly:true,injectedErrors:true,noEmailsSent:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
