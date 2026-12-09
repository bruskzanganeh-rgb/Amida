import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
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
  page.on('response', r=>{if(r.url().includes('/api/gigs/draft')) console.log('DRAFT',r.request().method(),r.status())})
  const evidence=[]
  for(const [width,height] of [[390,844],[1440,1000]]){
   await page.setViewportSize({width,height})
   await page.goto(origin+'/dashboard',{waitUntil:'networkidle',timeout:60000})
   console.log('OPEN',width)
   const created=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft')&&r.request().method()==='POST')
   await page.getByRole('button',{name:'New event',exact:true}).click()
   const response=await created; assert.equal(response.status(),200)
   const id=(await response.json()).id
   console.log('DRAFT CREATED',width)
   let releaseOld:()=>void=()=>{}
   const oldGate=new Promise<void>(resolve=>{releaseOld=resolve})
   let oldRequested:()=>void=()=>{}
   const oldStarted=new Promise<void>(resolve=>{oldRequested=resolve})
   await page.route('**/api/gigs/parse-schedule',async route=>{
    const entries=route.request().postDataJSON().entries
    const old=entries[0].text==='9-12'
    if(old){oldRequested();await oldGate}
    await route.fulfill({json:{sessions:Object.fromEntries(entries.map((entry:any)=>[entry.date,[{start:old?'09:00':'19:30',end:old?'12:00':'21:30'}]]))}})
   })
   try{
    const dialog=page.getByRole('dialog')
    const dates=dialog.locator('button[aria-pressed]:not([disabled])')
    await dates.nth(10).click();await dates.nth(12).click()
    await dialog.getByRole('button',{name:'Add times',exact:true}).click()
    const input=dialog.getByPlaceholder('e.g. rehearsal 10-12, concert 19')
    await input.fill('9-12');await input.press('Tab');await oldStarted
    await input.fill('1930-2130')
    const fresh=page.waitForResponse(r=>r.url().includes('/api/gigs/parse-schedule')&&r.request().postDataJSON().entries[0].text==='1930-2130')
    await input.press('Tab');assert.equal((await fresh).status(),200)
    await dialog.getByText('19:30–21:30',{exact:true}).waitFor()
    const stale=page.waitForResponse(r=>r.url().includes('/api/gigs/parse-schedule')&&r.request().postDataJSON().entries[0].text==='9-12')
    releaseOld();await stale
    await page.waitForTimeout(100)
    assert.equal(await dialog.getByText('09:00–12:00',{exact:true}).count(),0,'Old response must not restore old times')
    await dialog.getByRole('checkbox',{name:'All days same schedule',exact:true}).uncheck()
    const perDay=dialog.getByPlaceholder('e.g. rehearsal 10-12, concert 19')
    assert.equal(await perDay.count(),2)
    for(const field of await perDay.all())assert.equal(await field.inputValue(),'1930-2130')
    if(width<1024) await dialog.getByRole('button',{name:'Next',exact:true}).click()
    await dialog.getByPlaceholder(/Beethoven/).fill('TEST shared time persistence')
    await dialog.getByTestId('gig-type-select').click()
    await page.getByRole('option').first().click()
    const saved=page.waitForResponse(r=>r.url().includes('/rpc/save_gig_with_dates'))
    await dialog.getByRole('button',{name:'Create event',exact:true}).click()
    const savedResponse=await saved; assert.equal(savedResponse.status(),200,await savedResponse.text())
    assert.equal(await savedResponse.json(),id)
    await dialog.waitFor({state:'hidden'})
    const {data:days,error}=await client.from('gig_dates').select('schedule_text,sessions').eq('gig_id',id)
    assert.ifError(error);assert.equal(days?.length,2)
    for(const day of days!){
     assert.equal(day.schedule_text,'1930-2130')
     assert.deepEqual(day.sessions,[{start:'19:30',end:'21:30'}])
    }
    evidence.push({width,olderResponseIgnored:true,sharedTextRetainedOnBothDays:true,bothDatesPersistCorrectSessions:true})
    console.log('PASS',width,'late old parse ignored; shared times persisted on both dates')
   }finally{releaseOld();await page.unroute('**/api/gigs/parse-schedule');await client.from('gigs').delete().eq('id',id)}
  }
  fs.writeFileSync('../amida/review/implementation-gig-time-race-20261204.json',JSON.stringify({localOnly:true,scope:'Simulated parser responses with real local draft lifecycle; not real AI verification',role,cases:evidence},null,2))
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
