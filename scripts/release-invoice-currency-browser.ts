import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const origin=process.argv.includes('--baseline')?'http://127.0.0.1:3103':'http://127.0.0.1:3102'
 const stage=process.argv.includes('--baseline')?'baseline-filled':process.argv.includes('--filled')?'filled-after':process.argv.includes('--after')?'after':'before'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const role=process.argv.find(a=>a.startsWith('--role='))?.split('=')[1] || 'free'
 assert.ok(['free','owner','member'].includes(role))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))[role]
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar=new Map<string,string>()
 const client=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const browser=await chromium.launch({headless:true})
 try{
  const context=await browser.newContext({reducedMotion:"reduce"})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  const page=await context.newPage()
  await page.route('**/rest/v1/exchange_rates*', async route => {
    if(route.request().method()==='GET') await route.fulfill({status:200,contentType:'application/json',body:'null'})
    else await route.fulfill({status:201,contentType:'application/json',body:'{}'})
  })
  await page.route('**/api/exchange-rate?*',async route=>{
    const url=new URL(route.request().url());const target=url.searchParams.get('to')
    await route.fulfill({status:target==='GBP'?503:200,contentType:'application/json',body:JSON.stringify(target==='GBP'?{error:'TEST unavailable'}:{rate:.1})})
  })
  page.setDefaultTimeout(30000)
  const evidence=[]
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   console.log('OPEN',width)
   await page.goto(origin+'/finance',{waitUntil:'networkidle',timeout:60000})
   await page.getByRole('button',{name:'New invoice',exact:true}).click()
   const dialog=page.getByRole('dialog')
   await dialog.getByPlaceholder('Description',{exact:true}).fill('TEST concert fee')
   await dialog.getByPlaceholder('Amount',{exact:true}).fill('1234')
   console.log(await dialog.getByRole('combobox').evaluateAll(es=>es.map(e=>({label:e.getAttribute('aria-label'),text:e.textContent}))));await dialog.getByRole('combobox',{name:'Currency',exact:true}).click()
   await page.getByRole('option',{name:'EUR',exact:true}).click()
   await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveValue('123.4')
   await expect(dialog.getByRole('combobox',{name:'Currency',exact:true})).toContainText('EUR')
   await dialog.getByRole('combobox',{name:'Currency',exact:true}).click()
   await page.getByRole('option',{name:'GBP',exact:true}).click()
   await expect(page.getByText('Could not change currency.',{exact:false})).toBeVisible()
   await expect(dialog.getByPlaceholder('Amount',{exact:true})).toHaveValue('123.4')
   await expect(dialog.getByRole('combobox',{name:'Currency',exact:true})).toContainText('EUR')
   if(width<1024) await dialog.locator('summary').filter({hasText:'Preview'}).click()
   const preview=dialog.locator('[data-invoice-preview]:visible')
   await preview.getByText('TEST concert fee',{exact:true}).waitFor()
   assert.match(await preview.innerText(),/123[,.]40/)
   const bounds=await preview.boundingBox()
   console.log('BOUNDS',bounds)
   await page.screenshot({path:`../amida/review/invoice-currency-diagnostic-${role}-${width}.png`})
   assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=width)
   const overflow=await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1)
   assert.equal(overflow,false)
   await page.screenshot({animations:'disabled',path:`../amida/review/implementation-invoice-currency-${role}-${width}-20261204.png`})
   evidence.push({role,width,convertedEditedAmount:true,failedRatePreservesAmountAndCurrency:true,controlledRates:true,previewWithinViewport:true,dialogOverflow:false})
   await page.keyboard.press('Escape')
   console.log('PASS',width)

  }
  fs.writeFileSync(`../amida/review/implementation-invoice-currency-${role}-20261204.json`,JSON.stringify({scope:'Real local form with controlled rate/cache responses, not live provider. No invoice saved/sent or PDF generated.',cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
