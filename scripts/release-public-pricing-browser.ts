import assert from 'node:assert/strict'
import fs from 'node:fs'
import {chromium,expect} from '@playwright/test'
import {annualSavings,formatBillingPrice,type BillingPrices} from '../lib/billing-prices'
async function main(){
 const base='http://127.0.0.1:3102';const response=await fetch(base+'/api/stripe/prices');assert.equal(response.status,200);const prices:BillingPrices=await response.json();const browser=await chromium.launch();const results=[]
 try{for(const width of [320,390,1440]){
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});await page.goto(base,{waitUntil:'domcontentloaded',timeout:60000});await expect(page.getByRole('heading',{name:'More music. Less admin.'})).toBeVisible({timeout:60000});await expect(page.getByRole('link',{name:'Start for free',exact:true}).first()).toHaveAttribute('href','/signup');await page.screenshot({path:`../amida/review/landing-premium-hero-${width}-20261205.png`,animations:'disabled'});const monthly=page.getByRole('button',{name:'Monthly',exact:true}),yearly=page.getByRole('button',{name:'Yearly',exact:true});await expect(monthly).toBeVisible({timeout:60000});await monthly.click();
  for(const plan of ['pro','team'] as const)await expect(page.getByText(formatBillingPrice(prices[`${plan}-monthly`],'en'),{exact:true})).toBeVisible({timeout:60000});await yearly.click();
  for(const plan of ['pro','team'] as const){await expect(page.getByText(formatBillingPrice(prices[`${plan}-yearly`],'en',12),{exact:true})).toBeVisible();const discount=annualSavings(prices[`${plan}-monthly`],prices[`${plan}-yearly`]);await expect(page.getByText(`Billed annually (${formatBillingPrice(prices[`${plan}-yearly`],'en')}/yr)${discount>0?` · Save ${discount}%`:''}`,{exact:true})).toBeVisible()}
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:`../amida/review/landing-premium-full-${width}-20261205.png`,fullPage:true,animations:'disabled'});await yearly.scrollIntoViewIfNeeded();await page.screenshot({path:`../amida/review/stripe-public-pricing-${width}-20261205.png`,animations:'disabled'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);results.push({width,monthlyActual:true,yearlyActual:true,discountActual:true,noHorizontalOverflow:true});await page.close();console.log('PASS public pricing',width)
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-public-stripe-pricing-20261205.json',JSON.stringify({testMode:true,localOnly:true,results,prices},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
