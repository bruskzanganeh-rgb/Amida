import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')),browser=await chromium.launch(),cases=[]
 try{for(const role of ['owner','free','member']){
  const jar=new Map<string,string>(),a=accounts[role],auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:a.email,password:a.password})).error)
  for(const port of role==='owner'&&!process.argv.includes('--current')?[3103,3102]:[3102])for(const width of [390,1440]){
   const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'}),origin=`http://127.0.0.1:${port}`
   await context.addCookies([...jar].map(([name,value])=>({name,value,url:origin,sameSite:'Lax' as const})))
   const page=await context.newPage();let id=''
   try{
    await page.goto(origin+'/dashboard',{waitUntil:'networkidle',timeout:60000})
    console.log('OPEN',port,role,width)
    const responsePromise=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft')&&r.request().method()==='POST',{timeout:60000})
    responsePromise.catch(()=>{})
    await page.getByRole('button',{name:'New event',exact:true}).click()
    const response=await responsePromise;assert.equal(response.status(),200);id=(await response.json()).id
    const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible()
    for(const step of width<1024?[1,2]:[1]){
     if(step===2)await dialog.getByRole('button',{name:'Next',exact:true}).click()
     await page.screenshot({path:`../amida/review/gig-final-touch-${port}-${role}-${width}-step${step}-20261205.png`,fullPage:true})
     if(port===3102&&width<768){
      for(const field of await dialog.locator('input:not([type=hidden]):not([type=file]):not([type=checkbox]),button[role=combobox]').all()){
       if(await field.isVisible()){const box=await field.boundingBox();assert.ok(box&&box.height>=44,'Mobile field touch size')}
      }
     }
     const horizontal=await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1);assert.equal(horizontal,false)
     cases.push({role,port,width,step,horizontalOverflow:false})
    }
    fs.writeFileSync('../amida/review/implementation-gig-final-layout-partial-20261205.json',JSON.stringify({cases,inProgress:true},null,2))
    console.log('PASS gig form',port,role,width)
   }finally{
    await context.close()
    if(id){const removed=await auth.from('gigs').delete().eq('id',id);assert.ifError(removed.error)}
   }
  }
  await auth.auth.signOut({scope:'local'})
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-gig-final-touch-20261205.json',JSON.stringify({cases,realLocalDraftsRemoved:true,baselineOwnerOnly:true,sourceHash:createHash('sha256').update(fs.readFileSync('components/gigs/gig-dialog.tsx')).digest('hex')},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
