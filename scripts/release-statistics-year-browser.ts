import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-At','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {chromium,expect as baseExpect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const expect=baseExpect.configure({timeout:25000})
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const browser=await chromium.launch({headless:true}),cases=[]
 try{for(const role of ['free','owner','member']){
  const jar=new Map<string,string>(),account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage()
  const cid=randomUUID(),tid=randomUUID(),gid=randomUUID(),ongoingId=randomUUID(),name=`TEST year ${role}`
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL LIMIT 1`)
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${cid}','${name}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${tid}','${name}',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${gid}','${cid}','${tid}','2025-12-31',200.98,'SEK','completed','${name}','${account.id}','${company}'); INSERT INTO gig_dates(gig_id,user_id,date) VALUES('${gid}','${account.id}','2025-12-31'),('${gid}','${account.id}','2026-01-01'); COMMIT;`)

  const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1)
  const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1)
  const key=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
  sql(`BEGIN; INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${ongoingId}','${cid}','${tid}','${key(yesterday)}',200.98,'SEK','accepted','${name} ongoing','${account.id}','${company}'); INSERT INTO gig_dates(gig_id,user_id,date) VALUES('${ongoingId}','${account.id}','${key(yesterday)}'),('${ongoingId}','${account.id}','${key(tomorrow)}'); COMMIT;`)
  try{for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/finance?tab=analytics',{waitUntil:'domcontentloaded',timeout:60000})
   await expect(page.getByRole('button',{name:'Worked',exact:true})).toBeVisible({timeout:60000})
   await page.getByRole('combobox').nth(1).click();await page.getByRole('option',{name,exact:true}).click()
   await page.getByRole('combobox').nth(2).click();await page.getByRole('option',{name:'No position',exact:true}).click()
   await page.getByRole('button',{name:'Worked',exact:true}).click()
   const summary=page.locator('[data-slot="card"]').filter({has:page.getByText('Completed revenue',{exact:true})})
   for(const year of ['2025','2026','All years']){
    await page.getByRole('combobox').first().click();await page.getByRole('option',{name:year,exact:true}).click()
    const expected=year==='All years'?'200.98 SEK':'100.49 SEK'
    await expect(summary.getByText(expected,{exact:true})).toBeVisible()
    const chart=page.locator('[data-slot="card"]').filter({has:page.getByRole('button',{name:'Worked',exact:true})})
    await expect(chart.getByText(expected,{exact:true})).toBeVisible()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    cases.push({role,width,year,expected,summaryMatchesChart:true});console.log('PASS year allocation',role,width,year)
   }
   const upcoming=page.locator('[data-slot="card"]').filter({has:page.getByText('Upcoming revenue',{exact:true})})
   await expect(upcoming.getByText('100.49 SEK',{exact:true})).toBeVisible()
   const days=page.locator('[data-slot="card"]').filter({has:page.getByText('Upcoming work days',{exact:true})})
   await expect(days.getByText('1 day',{exact:true})).toBeVisible()
   await expect(days).toContainText(tomorrow.toLocaleDateString('en-US'))
   cases.push({role,width,ongoingGigRemainingDays:1,remainingFee:100.49,nextDate:key(tomorrow)})
   for(const table of await page.locator('table').all()){
    const row=table.locator('tbody tr').first()
    if(await row.count())assert.equal(await row.evaluate(el=>getComputedStyle(el).display),width<768?'grid':'table-row')
    if(width>=768)for(const cell of await table.locator('[data-numeric]').all())assert.equal(await cell.evaluate(el=>getComputedStyle(el).textAlign),'right')
   }
   await page.screenshot({path:`../amida/review/statistics-year-${role}-${width}.png`,fullPage:true,animations:'disabled'})
   const main=page.locator('main')
   const sections=await main.evaluate(el=>Math.ceil(el.scrollHeight/el.clientHeight))
   for(let section=1;section<sections;section++){
    await main.evaluate((el,index)=>{el.scrollTop=index*el.clientHeight},section)
    await page.screenshot({path:`../amida/review/statistics-year-${role}-${width}-section-${section}.png`,animations:'disabled'})
   }
   await main.evaluate(el=>{el.scrollTop=0})

  }}finally{sql(`BEGIN; DELETE FROM gigs WHERE id IN ('${gid}','${ongoingId}'); DELETE FROM gig_types WHERE id='${tid}'; DELETE FROM clients WHERE id='${cid}'; COMMIT;`);await context.close();await auth.auth.signOut({scope:'local'})}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-statistics-year-browser-20261204.json',JSON.stringify({localOnly:true,disposableLocalFixtures:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
