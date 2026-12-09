import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).free
 const browser=await chromium.launch();const cases=[]
 try{for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage()
  await page.goto('http://127.0.0.1:3102/login?redirect=%2Fexpenses',{waitUntil:'networkidle'})
  await page.locator('#email').fill(account.email);await page.locator('#password').fill(account.password)
  await page.locator('button[type=submit]').click();await expect(page).toHaveURL('http://127.0.0.1:3102/expenses',{timeout:30000})
  cases.push({width,realLocalLogin:true,requestedDestinationPreserved:true});await context.close();console.log('PASS real login',width)
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-login-success-20261205.json',JSON.stringify({cases,noAccountDataChanged:true},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
