import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'

async function main() {
 const origin='http://127.0.0.1:3102'
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).free
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'amida-receipt-video-'))
 const video=path.join(temp,'receipt.y4m')
 const width=600,height=800
 const y=Buffer.alloc(width*height,70)
 for(let row=100;row<690;row++) for(let col=140;col<450;col++) {
   const text=row>145 && row<650 && row%32<5 && col>165 && col<425
   y[row*width+col]=text?40:225
 }
 const chroma=Buffer.alloc(width*height/2,128)
 const frame=Buffer.concat([Buffer.from('FRAME\n'),y,chroma])
 fs.writeFileSync(video,Buffer.concat([Buffer.from('YUV4MPEG2 W600 H800 F15:1 Ip A1:1 C420jpeg\n'),...Array(20).fill(frame)]))
 const browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',`--use-file-for-fake-video-capture=${video}`]})
 try {
  const context=await browser.newContext({permissions:['camera'],reducedMotion:'reduce'})
  await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
  for(const viewport of [390,1440]){
   const page=await context.newPage()
   await page.setViewportSize({width:viewport,height:844})
   const response=await page.goto(origin+'/dashboard',{waitUntil:'domcontentloaded'})
   assert.ok(response?.headers()['permissions-policy'].includes('camera=(self)'))
   await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
   await page.getByRole('button',{name:'Scan paper receipt',exact:true}).click()
   await expect(page.getByTestId('receipt-detected-edges')).toBeVisible({timeout:15000}).catch(async e=>{console.log(await page.getByRole('dialog').innerText());console.log(await page.locator('video').count());await page.screenshot({path:'/tmp/amida-live-camera-debug.png'});throw e})
   await expect(page.getByText('Receipt found. Tap to capture.',{exact:true})).toBeVisible()
   await page.screenshot({path:`../amida/review/implementation-web-live-camera-${viewport}-20261207.png`})
   const videoElement=page.locator('video')
   assert.equal(await videoElement.evaluate(el=>((el as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0].readyState),'live')
   await page.getByRole('button',{name:'Capture receipt',exact:true}).click()
   await expect(page.getByRole('button',{name:'Use original',exact:true})).toBeVisible({timeout:20000})
   await expect(page.getByText('Cropped preview · original available',{exact:true})).toBeVisible()
   const image=page.getByRole('dialog').locator('img').first()
   await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(310)
   const cropWidth=await image.evaluate((el:HTMLImageElement)=>el.naturalWidth)
   await page.getByRole('button',{name:'Use original',exact:true}).click()
   await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(cropWidth)
   await expect(page.locator('video')).toHaveCount(0)
   await page.getByRole('button',{name:'Remove',exact:true}).click()
   await page.getByRole('button',{name:'Scan paper receipt',exact:true}).click()
   await expect(page.getByTestId('receipt-detected-edges')).toBeVisible({timeout:30000})
   // Keep a reference to the actual stream before closing to verify camera release.
   await page.locator('video').evaluate(el=>{(window as unknown as {testStream:MediaStream}).testStream=(el as HTMLVideoElement).srcObject as MediaStream})
   await page.getByRole('button',{name:'Close camera',exact:true}).click()
   await expect.poll(()=>page.evaluate(()=>(window as unknown as {testStream:MediaStream}).testStream.getTracks().every(t=>t.readyState==='ended'))).toBe(true)
   console.log('PASS LIVE CAMERA',viewport)
   await page.close()
  }
 } finally {
   await browser.close(); await auth.auth.signOut({scope:'local'});fs.rmSync(temp,{recursive:true,force:true})
 }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
