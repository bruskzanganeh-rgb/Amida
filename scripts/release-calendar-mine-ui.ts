import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${accounts.owner.id}' AND removed_at IS NULL`)
 const original=sql(`SELECT gig_visibility FROM companies WHERE id='${company}'`);assert.ok(['personal','shared'].includes(original))
 const type=sql(`SELECT id FROM gig_types WHERE company_id='${company}' LIMIT 1`)
 const preferences=JSON.parse(sql(`SELECT json_agg(json_build_object('user',user_id,'mine',show_only_my_data)) FROM company_settings WHERE user_id IN ('${accounts.owner.id}','${accounts.member.id}')`))
 const browser=await chromium.launch({headless:true})
 const fixtures=['owner','member'].map(role=>({role,id:randomUUID(),name:'TESTCAL'+randomUUID()})),cases=[]
 try{
  for(const f of fixtures)sql(`INSERT INTO gigs(id,user_id,company_id,gig_type_id,date,status,currency,fee,project_name) VALUES('${f.id}','${accounts[f.role].id}','${company}','${type}','2026-12-29','accepted','SEK',100,'${f.name}'); INSERT INTO gig_dates(gig_id,user_id,date) VALUES('${f.id}','${accounts[f.role].id}','2026-12-29')`)
  sql(`UPDATE companies SET gig_visibility='shared' WHERE id='${company}'`)
  for(const role of ['owner','member']){
   const jar=new Map<string,string>()
   const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
   assert.ifError((await auth.auth.signInWithPassword({email:accounts[role].email,password:accounts[role].password})).error)
   const context=await browser.newContext({reducedMotion:'reduce'})
   await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
   const page=await context.newPage()
   for(const width of [390,1440]) for(const mine of [false,true]){
    sql(`UPDATE company_settings SET show_only_my_data=${mine} WHERE user_id='${accounts[role].id}'`)
    await page.setViewportSize({width,height:width===390?844:1000})
    await page.goto('http://127.0.0.1:3102/calendar',{waitUntil:'networkidle'})
    for(const f of fixtures){
     const item=page.getByText(f.name,{exact:true})
     if(!mine||f.role===role)await expect(item).toBeVisible();else await expect(item).toHaveCount(0)
    }
    await page.screenshot({path:`../amida/review/implementation-calendar-mine-${role}-${width}-${mine}-20261204.png`})
    const rows=await auth.from('gigs').select('id,user_id,date,gig_dates(date)').neq('status','draft')
    assert.ifError(rows.error)
    const expected=(rows.data||[]).filter(g=>!mine||g.user_id===accounts[role].id).filter(g=>{
     const dates=g.gig_dates?.length?g.gig_dates.map((d:{date:string})=>d.date):[g.date]
     return dates.some((d:string)=>d.startsWith('2026-12'))
    }).length
    await page.getByRole('button',{name:'Year',exact:true}).click()
    const december=page.getByRole('heading',{name:'December',exact:true}).locator('..')
    await expect(december.getByText(`${expected} events`,{exact:true})).toBeVisible()
    if(!mine){
     await page.getByRole('button',{name:'Month',exact:true}).click()
     const own=fixtures.find(f=>f.role===role)!
     await page.getByText(own.name,{exact:true}).click()
     await page.getByRole('button',{name:'Edit Notes',exact:true}).filter({visible:true}).click()
     const input=page.locator('textarea').filter({visible:true})
     const note=`Verified calendar note ${role} ${width}`
     await input.fill(note)
     await page.getByRole('button',{name:'Close',exact:true}).filter({visible:true}).click()
     await page.getByRole('button',{name:'Keep editing',exact:true}).click()
     await expect(input).toHaveValue(note)
     await page.route('**/rest/v1/gigs*',async route=>{
      if(route.request().method()==='PATCH')await route.fulfill({status:200,contentType:'application/json',body:'null'});else await route.continue()
     })
     await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/rest/v1/gigs')),page.getByRole('button',{name:'Save',exact:true}).filter({visible:true}).click()])
     await expect(input).toHaveValue(note)
     await expect(input).toBeVisible()
     assert.notEqual(sql(`SELECT notes FROM gigs WHERE id='${own.id}'`),note)
     await page.unroute('**/rest/v1/gigs*')
     await page.getByRole('button',{name:'Save',exact:true}).filter({visible:true}).click()
     await expect(input).toHaveCount(0)
     assert.equal(sql(`SELECT notes FROM gigs WHERE id='${own.id}'`),note)
     await page.getByRole('button',{name:'Edit Notes',exact:true}).filter({visible:true}).click()
     await input.fill(note+' discarded')
     await page.getByRole('button',{name:'Close',exact:true}).filter({visible:true}).click()
     await page.getByRole('button',{name:'Discard changes',exact:true}).click()
     await expect(input).toHaveCount(0)
     assert.equal(sql(`SELECT notes FROM gigs WHERE id='${own.id}'`),note)
     if(width===1440){
      const other=fixtures.find(f=>f.role!==role)!
      await page.getByText(own.name,{exact:true}).click()
      await page.getByRole('button',{name:'Edit Notes',exact:true}).filter({visible:true}).click()
      await input.fill(note+' pending switch')
      await page.getByText(other.name,{exact:true}).click()
      await page.getByRole('button',{name:'Keep editing',exact:true}).click()
      await expect(input).toHaveValue(note+' pending switch')
      await page.getByText(other.name,{exact:true}).click()
      await page.getByRole('button',{name:'Discard changes',exact:true}).click()
      await expect(input).toHaveCount(0)
      await expect(page.getByRole('heading',{name:other.name,exact:true})).toBeVisible()
      assert.equal(sql(`SELECT notes FROM gigs WHERE id='${own.id}'`),note)
      await page.getByRole('button',{name:'Edit Notes',exact:true}).filter({visible:true}).click()
      await input.fill('Navigation draft')
      await page.getByRole('link',{name:'Invoices',exact:true}).filter({visible:true}).click()
      await page.getByRole('button',{name:'Keep editing',exact:true}).click()
      await expect(input).toHaveValue('Navigation draft')
      await expect(page).toHaveURL(/\/calendar$/)
      await page.getByRole('link',{name:'Invoices',exact:true}).filter({visible:true}).click()
      await page.getByRole('button',{name:'Discard changes',exact:true}).click()
      await expect(page).toHaveURL(/\/finance$/)
      assert.notEqual(sql(`SELECT notes FROM gigs WHERE id='${other.id}'`),'Navigation draft')
     }
    }
    cases.push({role,width,mine,correctVisibleEvents:true,yearCountVerified:expected,notesFailureAndRetryVerified:!mine});console.log('PASS',role,width,mine)
   }
   await context.close();await auth.auth.signOut({scope:'local'})
  }
 }finally{
  await browser.close()
  for(const p of preferences)sql(`UPDATE company_settings SET show_only_my_data=${p.mine===null?'NULL':p.mine} WHERE user_id='${p.user}'`)
  sql(`DELETE FROM gigs WHERE id IN (${fixtures.map(f=>"'"+f.id+"'").join(',')}); UPDATE companies SET gig_visibility='${original}' WHERE id='${company}'`)
 }
 fs.writeFileSync('../amida/review/implementation-calendar-mine-ui-20261204.json',JSON.stringify({localOnly:true,fixturesRemoved:true,visibilityRestored:true,cases},null,2));console.log('PASS real calendar Mine UI: 8 cases')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
