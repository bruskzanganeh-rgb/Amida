import {chromium,expect} from '@playwright/test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
async function main(){
 const browser=await chromium.launch({headless:true}),cases=[]
 try{
  for(const locale of ['en','sv']) for(const width of [390,1440]){
   const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'allow'})
   try{
    await context.addCookies([{name:'NEXT_LOCALE',value:locale,url:'http://127.0.0.1:3102'}])
    const page=await context.newPage();page.setDefaultTimeout(20000)
    const response=await page.goto('http://127.0.0.1:3102/offline',{waitUntil:'load'})
    assert.equal(response?.status(),200);assert.equal(new URL(page.url()).pathname,'/offline')
    assert.equal(await page.locator('html').getAttribute('lang'),locale)
    await page.evaluate(async()=>{
     await caches.open('amida-offline-v1');await caches.open('unrelated-preserved')
     await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready
     if(!navigator.serviceWorker.controller)await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(),{once:true}))
    })
    const cache=await page.evaluate(async()=>({keys:await caches.keys(),body:await (await caches.match('/offline'))?.text()}))
    assert.ok(cache.keys.includes('amida-offline-v2'));assert.ok(!cache.keys.includes('amida-offline-v1'));assert.ok(cache.keys.includes('unrelated-preserved'))
    assert.ok(cache.body?.includes('You’re offline'));assert.ok(!cache.body?.includes('__next'))
    await context.setOffline(true)
    await page.goto('http://127.0.0.1:3102/dashboard',{waitUntil:'load'})
    await expect(page.getByRole('heading',{name:locale==='sv'?'Du är offline':'You’re offline'})).toBeVisible()
    assert.equal(await page.locator('html').getAttribute('lang'),locale)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const retry=page.getByRole('button',{name:locale==='sv'?'Försök igen':'Try again'});await retry.focus();await expect(retry).toBeFocused()
    assert.ok((await retry.boundingBox())!.height>=44)
    await page.screenshot({path:`../amida/review/implementation-offline-${locale}-${width}-20261205.png`})
    await context.setOffline(false)
    await Promise.all([page.waitForURL(/\/login/),retry.click()])
    cases.push({locale,width,publicOffline200:true,actualServiceWorkerFallback:true,selectedLanguage:true,keyboardRetry:true,returnsToOriginalDestination:true,oldCacheRemoved:true,unrelatedCachePreserved:true})
    console.log('PASS',locale,width)
   }finally{await context.close()}
  }
  fs.writeFileSync('../amida/review/implementation-offline-browser-20261205.json',JSON.stringify({cases,noAccountData:true,scope:'Local Chromium real service worker offline navigation and online retry; not physical phone'},null,2))
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
