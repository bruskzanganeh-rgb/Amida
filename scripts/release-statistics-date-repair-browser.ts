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
  const page=await context.newPage();page.setDefaultTimeout(20000);page.on('request',r=>{if(r.url().endsWith('/api/client-error'))console.log('APP ERROR',r.postDataJSON().message)});page.on('pageerror',error=>console.log('PAGE ERROR',error.message))
  const cid=randomUUID(),tid=randomUUID(),gid=randomUUID(),name=`TEST year ${role}`
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL LIMIT 1`)
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${cid}','${name}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${tid}','${name}',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${gid}','${cid}','${tid}','2025-12-31',200.98,'SEK','completed','${name}','${account.id}','${company}'); UPDATE gigs SET total_days=2 WHERE id='${gid}'; COMMIT;`)

  try{for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto('http://127.0.0.1:3102/finance?tab=analytics',{waitUntil:'domcontentloaded',timeout:60000})
   await expect(page.getByRole('button',{name:'Worked',exact:true})).toBeVisible({timeout:60000})
   const warning=page.locator('details').filter({hasText:'Check dates'})
   await warning.locator('summary').click();await warning.getByRole('link',{name,exact:true}).click()
   const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible({timeout:15000})
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   await expect(page).toHaveURL(/finance\?tab=analytics/)
   assert.equal(sql(`SELECT count(*) FROM gig_dates WHERE gig_id='${gid}'`),'0')
   await page.locator('details').filter({hasText:'Check dates'}).locator('summary').click()
   await page.getByRole('link',{name,exact:true}).click();await expect(dialog).toBeVisible()
   await dialog.locator('button[aria-pressed]:not([disabled])').first().click()
   if(width===390)await dialog.getByRole('button',{name:'Next',exact:true}).click()
   await dialog.getByRole('button',{name:'Save changes',exact:true}).click()
   await expect(page).toHaveURL(/finance\?tab=analytics/)
   await expect(page.getByRole('button',{name:'Worked',exact:true})).toBeVisible()
   await expect(page.locator('details').filter({hasText:'Check dates'}).getByRole('link',{name,exact:true})).toHaveCount(0)
   assert.ok(Number(sql(`SELECT count(*) FROM gig_dates WHERE gig_id='${gid}'`))>0)
   await page.goto(`http://127.0.0.1:3102/gigs?edit=${randomUUID()}&from=statistics`)
   await expect(page).toHaveURL(/finance\?tab=analytics/)
   await expect(page.getByText('This gig is unavailable or you no longer have access.',{exact:true})).toBeVisible()
   cases.push({role,width,cancelPreservesDates:true,unavailableReturnsWithFeedback:true,warningToEditor:true,savedDates:true,returnedToStatistics:true,warningCleared:true});console.log('PASS date repair',role,width)
   sql(`DELETE FROM gig_dates WHERE gig_id='${gid}'; UPDATE gigs SET total_days=2 WHERE id='${gid}'`)

  }}catch(error){console.log('FAILED PAGE',page.url(),(await page.locator('body').innerText()).slice(0,2500));await page.screenshot({path:'../amida/review/statistics-date-repair-failure.png',fullPage:true});throw error}finally{sql(`BEGIN; DELETE FROM gigs WHERE id='${gid}'; DELETE FROM gig_types WHERE id='${tid}'; DELETE FROM clients WHERE id='${cid}'; COMMIT;`);await context.close();await auth.auth.signOut({scope:'local'})}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-statistics-date-repair-browser-20261204.json',JSON.stringify({localOnly:true,disposableLocalFixtures:true,cases},null,2))
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
