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
  page.on('request',r=>{if(r.url().includes('/api/gigs/draft')) console.log('DRAFT',r.method(),r.url())})
  page.on('pageerror',error=>console.log('PAGE ERROR',error.stack))
  page.on('response',response=>{if(response.url().includes('/api/gigs/draft')) console.log('DRAFT RESPONSE',response.status(),response.url());if(response.status()>=400)console.log('HTTP ERROR',response.status(),new URL(response.url()).pathname)})
  page.on('console',message=>{if(message.type()==='error')console.log('CONSOLE ERROR',message.text().slice(0,2000))})
  for(const [name,width,height] of [['small-mobile',320,740],['mobile',390,844],['desktop',1440,1000]] as const){
   if(process.argv.includes('--only-desktop') && width<1024) continue
   await page.setViewportSize({width,height})
   await page.goto(origin+'/dashboard',{waitUntil:'networkidle'})
   if(role==='free') await page.getByText('Your usage this month',{exact:true}).waitFor({state:'visible'})
   await page.getByText(role==='free'?'Release free':'Release business',{exact:false}).first().waitFor({state:'visible'})
   if(process.argv.includes('--business-filter')){
    const other=role==='owner'?'member':'owner'
    const mine=page.getByRole('button',{name:'Mine',exact:true})
    const all=page.getByRole('button',{name:'All',exact:true})
    if(await mine.count()) await mine.click()
    await page.getByText(`TEST Business ${other} gig`,{exact:true}).first().waitFor({state:'visible'})
    const saved=page.waitForResponse(r=>r.url().includes('/rest/v1/company_settings') && r.request().method()==='PATCH')
    await all.click()
    assert.ok((await saved).ok(),'Filter preference write must succeed')
    await page.getByText(`TEST Business ${other} gig`,{exact:true}).first().waitFor({state:'hidden'})
    await page.getByText(`TEST Business ${role} gig`,{exact:true}).first().waitFor({state:'visible'})
    await page.reload({waitUntil:'networkidle'})
    await mine.waitFor({state:'visible'})
    assert.equal(await page.getByText(`TEST Business ${other} gig`,{exact:true}).count(),0,'Mine survives reload')
    const restored=page.waitForResponse(r=>r.url().includes('/rest/v1/company_settings') && r.request().method()==='PATCH')
    await mine.click()
    assert.ok((await restored).ok())
    await page.getByText(`TEST Business ${other} gig`,{exact:true}).first().waitFor({state:'visible'})
    await page.route('**/rest/v1/company_settings*',async route=>{
     if(route.request().method()==='PATCH') return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Injected local test failure'})})
     return route.continue()
    })
    await all.click()
    await page.getByText('Could not save your view. Please try again.',{exact:true}).waitFor({state:'visible'})
    await all.waitFor({state:'visible'})
    await page.getByText(`TEST Business ${other} gig`,{exact:true}).first().waitFor({state:'visible'})
    await page.unroute('**/rest/v1/company_settings*')
    console.log(`PASS ${role} ${name}: All/Mine filters and persists across reload`)
    console.log(`PASS ${role} ${name}: failed save retains previous view and shows error`)
   }
   if(process.argv.includes('--sponsor')){
    const sponsor=page.getByRole('link').filter({hasText:'TEST Music Partner'})
    if(role==='free'){
     await sponsor.first().waitFor({state:'visible'})
     assert.equal(await sponsor.first().getAttribute('href'),'https://example.com')
    }else{
     await page.getByText(/^Business$/i).waitFor({state:'visible'})
     assert.equal(await sponsor.count(),0)
    }
    console.log(`PASS ${role} ${name}: sponsor visibility and link`)
   }
   // Framer staggered entrances do not honor the browser reduced-motion setting here.
   await page.waitForTimeout(1200)
   if(process.argv.includes('--draft-filter')){
    const own=role==='owner'?'#990051':'#990052'
    const other=role==='owner'?'#990052':'#990051'
    const all=page.getByRole('button',{name:'All',exact:true})
    const mine=page.getByRole('button',{name:'Mine',exact:true})
    if(await mine.count()) await mine.click()
    await page.getByRole('link').filter({hasText:other}).waitFor({state:'visible'})
    await all.click()
    await page.getByRole('link').filter({hasText:other}).waitFor({state:'hidden'})
    await page.getByRole('link').filter({hasText:own}).waitFor({state:'visible'})
    await mine.click()
    await page.getByRole('link').filter({hasText:other}).waitFor({state:'visible'})
    console.log(`PASS ${role} ${name}: draft invoices respect All/Mine`)
   }
   if(process.argv.includes('--draft-error')){
    await page.route('**/rest/v1/invoices*',route=>{
     if(new URL(route.request().url()).searchParams.get('status')==='eq.draft') return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({message:'Injected draft read failure'})})
     return route.continue()
    })
    await page.reload({waitUntil:'networkidle'})
    await page.getByText('Could not load draft invoices.',{exact:true}).waitFor({state:'visible'})
    await page.unroute('**/rest/v1/invoices*')
    await page.getByRole('button',{name:'Try again',exact:true}).click()
    await page.getByRole('link').filter({hasText:'#990042'}).waitFor({state:'visible'})
    await page.getByText('Could not load draft invoices.',{exact:true}).waitFor({state:'hidden'})
    console.log(`PASS ${name}: draft read error and recovery`)
   }
   if(process.argv.includes('--nav-check')){
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
    assert.equal(overflow,false,'No horizontal page overflow')
    const accountButton=page.getByRole('button').filter({hasText:'Release business'})
    await accountButton.click()
    await page.getByRole('menuitem',{name:'Settings',exact:true}).waitFor({state:'visible'})
    await page.getByRole('menu').press('Escape')
    await page.getByRole('menu').waitFor({state:'hidden'})
    console.log(`PASS ${name}: account menu and no horizontal overflow`)
   }
   await page.screenshot({path:`../amida/review/implementation-overview-${stage}-${role}-${name}-20261204.png`,fullPage:true})
   console.log(name,page.url(),(await page.locator('body').innerText()).slice(0,1800))
   if(process.argv.includes('--draft-invoice')){
    const draft=page.getByRole('link').filter({hasText:'#990042'})
    await draft.click()
    await page.getByRole('dialog').waitFor({state:'visible'})
    console.log(`PASS ${name}: dashboard draft opens real invoice dialog`,(await page.getByRole('dialog').innerText()).slice(0,200))
    await page.keyboard.press('Escape')
   }
   if(process.argv.includes('--race')){
    let release!: () => void
    const gate=new Promise<void>(resolve=>{release=resolve})
    let received!: () => void
    const serverCreated=new Promise<void>(resolve=>{received=resolve})
    let lateId=''
    await page.route('**/api/gigs/draft',async route=>{
     if(route.request().method()!=='POST') return route.continue()
     const response=await route.fetch()
     assert.equal(response.status(),200)
     lateId=(await response.json()).id
     received()
     await gate
     await route.fulfill({response})
    },{times:1})
    await page.getByRole('button',{name:'New event',exact:true}).click()
    await serverCreated
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state:'hidden'})
    let reopenedId=''
    if(process.argv.includes('--reopen')){
     const nextCreated=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft') && r.request().method()==='POST')
     await page.getByRole('button',{name:'New event',exact:true}).click()
     const nextResponse=await nextCreated
     assert.equal(nextResponse.status(),200)
     reopenedId=(await nextResponse.json()).id
     assert.notEqual(reopenedId,lateId)
    }
    const removed=page.waitForResponse(r=>r.url().includes(`/api/gigs/draft?id=${lateId}`) && r.request().method()==='DELETE')
    release()
    console.log('Released delayed draft',lateId)
    assert.equal((await removed).status(),200,'Late draft must be cleaned after closing')
    if(reopenedId){
     await page.getByRole('dialog').waitFor({state:'visible'})
     const {data,error}=await client.from('gigs').select('id').eq('id',reopenedId).single()
     assert.ifError(error)
     assert.equal(data.id,reopenedId,'New draft must survive old response')
     const cleaned=page.waitForResponse(r=>r.url().includes(`/api/gigs/draft?id=${reopenedId}`) && r.request().method()==='DELETE')
     await page.keyboard.press('Escape')
     assert.equal((await cleaned).status(),200,'New form must own its own draft')
    }
    console.log(`PASS ${name}: delayed response cleaned; reopened draft preserved and independently cleaned`)
   }
   if(process.argv.includes('--actions')){
    const created=page.waitForResponse(r=>r.url().endsWith('/api/gigs/draft') && r.request().method()==='POST')
    await page.getByRole('button',{name:'New event',exact:true}).click()
    assert.equal((await created).status(),200,'Draft creation must succeed')
    await page.getByRole('dialog').waitFor({state:'visible'})
    if(process.argv.includes('--gig-layout')){
     await page.getByRole('button',{name:/Amida Smart Import/}).waitFor({state:'visible'})
     await page.screenshot({path:`../amida/review/implementation-gig-dates-first-${name}-20261204.png`})
    }
    if(process.argv.includes('--date-state')){
     const dialog=page.getByRole('dialog')
     const dates=dialog.locator('button[aria-pressed]:not([disabled])')
     const first=await dates.nth(10).getAttribute('aria-label')
     const second=await dates.nth(12).getAttribute('aria-label')
     await dates.nth(10).click()
     await dates.nth(12).click()
     await dialog.getByLabel('Venue for all dates').fill('TEST Common hall')
     assert.equal(await dialog.locator('button[aria-pressed="true"]').count(),2)
     if(process.argv.includes('--venue-override')){
      await dialog.getByRole('button',{name:'Add times',exact:true}).click()
      await dialog.getByRole('checkbox',{name:'All days same schedule',exact:true}).uncheck()
      await dialog.getByRole('textbox',{name:/Venue for [0-9]/}).last().fill('TEST Other hall')
     }

     if(width<1024){
      await dialog.getByRole('button',{name:'Next',exact:true}).click()
      await dialog.getByRole('button',{name:'Back',exact:true}).click()
     }
     assert.equal(await dialog.getByLabel('Venue for all dates').inputValue(),'TEST Common hall')
     for(const date of [first,second]) assert.equal(await dialog.getByRole('button',{name:date!,exact:true}).getAttribute('aria-pressed'),'true')
     assert.equal(await dialog.getByRole('button',{name:/Amida Smart Import/}).count(),1,'One clear import entry')
     console.log(`PASS ${role}/${name}: two separate dates and common venue survive step navigation`)
    }
    if(process.argv.includes('--save-gig')){
     const dialog=page.getByRole('dialog')
     if(width<1024) await dialog.getByRole('button',{name:'Next',exact:true}).click()
     const project=`TEST save-reopen ${role} ${name}`
     await dialog.getByPlaceholder(/Beethoven/).fill(project)
     await dialog.getByTestId('gig-type-select').click()
     await page.getByRole('option').first().click()
     const response=page.waitForResponse(r=>r.url().includes('/rpc/save_gig_with_dates'))
     await dialog.getByRole('button',{name:'Create event',exact:true}).click()
     const saved=await response
     assert.equal(saved.status(),200,await saved.text())
     const id=await saved.json()
     try{
      await dialog.waitFor({state:'hidden'})
      const {data:record,error}=await client.from('gigs').select('venue,total_days,status').eq('id',id).single()
      assert.ifError(error)
      assert.equal(record.venue,'TEST Common hall')
      assert.equal(record.total_days,2)
      assert.notEqual(record.status,'draft')
      const {data:days,error:datesError}=await client.from('gig_dates').select('date,venue').eq('gig_id',id)
      assert.ifError(datesError)
      assert.equal(days?.length,2)
      if(process.argv.includes('--venue-override')) assert.equal(days?.filter(d=>d.venue==='TEST Other hall').length,1)
      console.log(`PASS ${role}/${name}: browser save persisted parent and two dates`)
      if(process.argv.includes('--reopen-gig')){
       await page.goto(origin+'/gigs',{waitUntil:'networkidle'})
       await page.getByText(project,{exact:true}).filter({visible:true}).first().click()
       await page.locator('button[title="Edit"]:visible').first().click()
       const edit=page.getByRole('dialog')
       await edit.waitFor({state:'visible'})
       await page.getByLabel('Venue for all dates').waitFor({state:'visible'})
       assert.equal(await page.getByLabel('Venue for all dates').inputValue(),'TEST Common hall')
       await edit.locator('button[aria-pressed="true"]').first().waitFor({state:'visible'})
       assert.equal(await edit.locator('button[aria-pressed="true"]').count(),2)
       if(process.argv.includes('--venue-override')) {
        const venue=edit.getByRole('textbox',{name:/Venue for [0-9]/}).last()
        await venue.waitFor({state:'visible'})
        assert.equal(await venue.inputValue(),'TEST Other hall')
        await page.screenshot({path:`../amida/review/implementation-gig-venue-${role}-${name}-20261204.png`})
       }
       await page.getByLabel('Venue for all dates').fill('TEST Changed hall')
       await page.getByLabel('Venue for all dates').press('Tab')
       assert.equal(await page.getByLabel('Venue for all dates').inputValue(),'TEST Changed hall','Field must retain edit after blur')
       if(width<1024) await edit.getByRole('button',{name:'Next',exact:true}).click()
       if(process.argv.includes('--calendar-chain')) {
        await edit.getByTestId('gig-status-select').click()
        await page.getByRole('option',{name:'Accepted',exact:true}).click()
       }
       const update=page.waitForResponse(r=>r.url().includes('/rpc/save_gig_with_dates'))
       await edit.getByRole('button',{name:'Save changes',exact:true}).click()
       const updateResponse=await update
       assert.equal(updateResponse.status(),200)
       const submitted=updateResponse.request().postDataJSON()
       assert.equal(submitted.p_id,id,'Edit must target the created record')
       assert.equal(submitted.p_gig.venue,'TEST Changed hall','Edited venue must be sent')
       await edit.waitFor({state:'hidden'})
       const updated=await client.from('gigs').select('venue').eq('id',id).single()
       assert.ifError(updated.error)
       assert.equal(updated.data.venue,'TEST Changed hall')
       console.log(`PASS ${role}/${name}: reopen retains dates and venue; editing persists changed venue`)
       if(process.argv.includes('--calendar-chain')){
        const status=await client.from('gigs').select('status').eq('id',id).single()
        assert.ifError(status.error)
        assert.equal(status.data.status,'accepted')
        await page.goto(origin+'/calendar',{waitUntil:'domcontentloaded'})
        const occurrences=page.getByText(project,{exact:true}).filter({visible:true})
        await occurrences.first().waitFor({state:'visible'})
        assert.equal(await occurrences.count(),2,'One calendar entry per selected date')
        await occurrences.first().click()
        await page.getByText('Accepted',{exact:true}).filter({visible:true}).first().waitFor({state:'visible'})
        await page.screenshot({path:`../amida/review/implementation-calendar-chain-${role}-${name}-20261204.png`})
        console.log(`PASS ${role}/${name}: edited accepted status and two calendar dates visible`)
       }

      }
     }finally{
      const {error}=await client.from('gigs').delete().eq('id',id)
      assert.ifError(error)
     }
     continue
    }
    if(process.argv.includes('--dirty-guard')){
     await page.getByRole('dialog').press('Escape')
     await page.getByRole('alertdialog').waitFor({state:'visible'})
     await page.getByRole('button',{name:'Keep editing',exact:true}).click()
     await page.getByRole('alertdialog').waitFor({state:'hidden'})
     await page.getByRole('dialog').waitFor({state:'visible'})
     assert.equal(await page.getByLabel('Venue for all dates').inputValue(),'TEST Common hall')
     assert.equal(await page.getByRole('dialog').locator('button[aria-pressed="true"]').count(),2)
     console.log(`PASS ${role}/${name}: Escape asks before discard; Keep editing preserves dates and venue`)
    }
    const removed=page.waitForResponse(r=>r.url().includes('/api/gigs/draft?id=') && r.request().method()==='DELETE')
    await page.keyboard.press('Escape')
    if(process.argv.includes('--date-state')) await page.getByRole('button',{name:'Discard changes',exact:true}).click()
    assert.equal((await removed).status(),200,'Cancel must clean up draft')
    await page.getByRole('dialog').waitFor({state:'hidden'})
    await page.getByRole('button',{name:'Scan receipt',exact:true}).click()
    await page.getByRole('dialog').waitFor({state:'visible'})
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state:'hidden'})
    console.log(`PASS ${name}: New event and Scan receipt open and close existing dialogs`)
   }

  }
 }finally{await browser.close();await client.auth.signOut()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
