import fs from 'node:fs'
import assert from 'node:assert/strict'
import { chromium, webkit, expect } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'
import { createCanvas } from '@napi-rs/canvas'
async function main() {
 const origin = 'http://127.0.0.1:3102'
 const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const account = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).free
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar = new Map<string,string>()
 const client = createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await client.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const canvas = createCanvas(600,800)
 const ctx = canvas.getContext('2d')
 ctx.fillStyle='#454545'; ctx.fillRect(0,0,600,800)
 ctx.fillStyle='#f7f5ec'; ctx.fillRect(140,100,310,590)
 ctx.fillStyle='#202020'; ctx.font='22px sans-serif'
 ctx.fillText('TEST RECEIPT',160,140)
 for(let y=180;y<650;y+=32) ctx.fillRect(165,y,245,5)
 const buffer=canvas.toBuffer('image/jpeg')
 const browser=await (process.argv.includes('--webkit') ? webkit : chromium).launch({headless:true})
 try {
  const context=await browser.newContext({reducedMotion:'reduce'})
  await context.addInitScript(()=>{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>Promise.reject(new DOMException('Denied','NotAllowedError'))})})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  for(const width of [390,1440]){
   const page=await context.newPage() 
   await page.setViewportSize({width,height:844})
   await page.goto(origin+'/dashboard',{waitUntil:'domcontentloaded'})
   await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
   // Test device-camera fallback through the explicit fallback control.
   await page.getByRole('button',{name:'Scan paper receipt',exact:true}).click()
   await expect(page.getByRole('button',{name:'Use device camera',exact:true})).toBeVisible({timeout:15000}).catch(async e=>{console.log(await page.getByRole('dialog').innerText());await page.screenshot({path:'/tmp/amida-receipt-fallback-debug.png'});throw e})
   const open=page.waitForEvent('filechooser')
   await page.getByRole('button',{name:'Use device camera',exact:true}).click()
   const chooser=await open
   assert.equal(await chooser.element().getAttribute('capture'),'environment')
   await chooser.setFiles({name:'test-receipt.jpg',mimeType:'image/jpeg',buffer})
   await expect(page.getByRole('button',{name:'Use original',exact:true})).toBeVisible({timeout:20000})
   await expect(page.getByText('test-receipt-cropped.jpg',{exact:true})).toBeVisible()
   const image=page.getByRole('dialog').locator('img').first()
   await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(310)
   assert.ok(await image.evaluate((el:HTMLImageElement)=>el.naturalWidth<500))
   await page.screenshot({path:`../amida/review/implementation-web-receipt-crop-${width}-20261207.png`})
   await page.getByRole('button',{name:'Use original',exact:true}).click()
   await expect(page.getByText('test-receipt.jpg',{exact:true})).toBeVisible()
   await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toEqual(600)
   // The ordinary file chooser must also run auto-crop, not just the dedicated camera input.
   await page.getByRole('button',{name:'Remove',exact:true}).click()
   const fileChooser = page.waitForEvent('filechooser')
   await page.getByRole('button',{name:'Choose a file or photo',exact:true}).click()
   await (await fileChooser).setFiles({name:'from-gallery.jpg',mimeType:'image/jpeg',buffer})
   await expect(page.getByText('from-gallery-cropped.jpg',{exact:true})).toBeVisible({timeout:20000})
   await page.getByRole('button',{name:'Remove',exact:true}).click()
   // A very low-contrast image must be adjustable, not silently accepted as cropped.
   const flat=createCanvas(600,800)
   const fc=flat.getContext('2d')
   fc.fillStyle='#ebebeb';fc.fillRect(0,0,600,800)
   fc.fillStyle='#f4f4f4';fc.fillRect(140,100,310,590)
   const fallback=page.waitForEvent('filechooser')
   await page.getByRole('button',{name:'Choose a file or photo',exact:true}).click()
   await (await fallback).setFiles({name:'low-contrast.jpg',mimeType:'image/jpeg',buffer:flat.toBuffer('image/jpeg')})
   await expect(page.getByText('Receipt edges were not clear. Adjust the crop or keep the full photo.')).toBeVisible({timeout:20000})
   await page.getByRole('button',{name:'Adjust crop',exact:true}).click()
   await expect(page.getByRole('button',{name:'Apply crop',exact:true})).toBeVisible()
   const left=page.getByRole('slider',{name:'Left',exact:true})
   const right=page.getByRole('slider',{name:'Right',exact:true})
   await left.fill('23')
   await right.fill('75')
   await page.getByRole('slider',{name:'Top',exact:true}).fill('12')
   await page.getByRole('slider',{name:'Bottom',exact:true}).fill('86')
   await page.screenshot({path:`../amida/review/implementation-web-receipt-adjust-${process.argv.includes('--webkit')?'webkit':'chromium'}-${width}-20261207.png`})
   await page.getByRole('button',{name:'Apply crop',exact:true}).click()
   await expect(page.getByText('low-contrast-cropped.jpg',{exact:true})).toBeVisible()
   await expect.poll(()=>page.getByRole('dialog').locator('img').first().evaluate((el:HTMLImageElement)=>el.naturalWidth)).toEqual(312)
   await page.getByRole('button',{name:'Use original',exact:true}).click()
   await expect(page.getByText('low-contrast.jpg',{exact:true})).toBeVisible()
   console.log('PASS',width)
   await page.close()
  }
 } finally {await browser.close();await client.auth.signOut({scope:'local'})}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
