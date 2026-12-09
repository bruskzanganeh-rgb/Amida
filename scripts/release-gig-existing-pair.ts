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
 try{for(const role of ['owner']){
  const jar=new Map<string,string>(),account=accounts[role]
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
  const page=await context.newPage();page.setDefaultTimeout(20000);page.on('request',r=>{if(r.url().endsWith('/api/client-error'))console.log('APP ERROR',r.postDataJSON().message)});page.on('pageerror',error=>console.log('PAGE ERROR',error.message))
  const cid=randomUUID(),tid=randomUUID(),gid=randomUUID(),name=`TEST year ${role}`
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL LIMIT 1`)
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${cid}','${name}','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${tid}','${name}',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,status,project_name,user_id,company_id) VALUES('${gid}','${cid}','${tid}','2025-12-31',200.98,'SEK','completed','${name}','${account.id}','${company}'); UPDATE gigs SET venue='Concert hall Helsinki',notes='Soundcheck with the orchestra before the evening concert.',invoice_notes='Rehearsal and concert engagement' WHERE id='${gid}'; INSERT INTO gig_dates(gig_id,user_id,date,schedule_text,venue) VALUES('${gid}','${account.id}','2026-12-10','09:00–12:00','Concert hall Helsinki'),('${gid}','${account.id}','2026-12-11','19:00–21:30','Second concert venue'); COMMIT;`)

  try{for(const port of [3103,3102])for(const width of [390,1440]){
   await page.setViewportSize({width,height:900})
   await page.goto(`http://127.0.0.1:${port}/gigs?edit=${gid}`,{waitUntil:'domcontentloaded',timeout:60000})
   if(port===3103){
    await page.getByRole('tab',{name:/History/}).click()
    await page.getByPlaceholder('Search...').filter({visible:true}).fill(name)
    if(width<1024)await page.getByTitle('Edit event',{exact:true}).filter({visible:true}).click()
    else{await page.getByRole('row').filter({hasText:name}).getByTitle('More',{exact:true}).click();await page.getByRole('menuitem',{name:'Edit event',exact:true}).click()}
   }
   const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible({timeout:60000})
   for(const step of width<1024?[1,2]:[1]){
    if(step===2)await dialog.getByRole('button',{name:'Next',exact:true}).click()
    if((port===3103&&step===1)||(port===3102&&(step===2||width>=1024)))await expect(dialog.getByRole('combobox').filter({hasText:name})).toHaveCount(2,{timeout:60000})
    if(port===3102&&step===1)await expect(dialog.locator('button[aria-pressed=true]')).toHaveCount(2,{timeout:60000})
    if(port===3103&&(step===2||width>=1024))await expect.poll(async()=>dialog.locator('input').evaluateAll(es=>es.map(e=>(e as HTMLInputElement).value)),{timeout:60000}).toContain('09:00–12:00')
    await page.screenshot({animations:'disabled',path:`../amida/review/gig-existing-pair-${port}-${role}-${width}-step${step}-20261205.png`})
    assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1),false)
    if(port===3102&&width<768)for(const button of await dialog.locator('button:not([role=checkbox])').all()){if(await button.isVisible()){const box=await button.boundingBox();assert.ok(box&&box.height>=44,'Mobile button must be at least44px')}}
    for(const checkbox of await dialog.getByRole('checkbox').all()){if(await checkbox.isVisible()){const box=await checkbox.boundingBox();assert.ok(box&&Math.abs(box.height-box.width)<1,'Checkbox stays square')}}
    const scrollers=dialog.locator('*');const index=await scrollers.evaluateAll(els=>els.findIndex(e=>e.scrollHeight>e.clientHeight+30&&['auto','scroll'].includes(getComputedStyle(e).overflowY)))
    if(index>=0){await scrollers.nth(index).evaluate(e=>{e.scrollTop=e.scrollHeight});await page.screenshot({animations:'disabled',path:`../amida/review/gig-existing-pair-${port}-${role}-${width}-step${step}-bottom-20261205.png`})}
   }
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
   assert.equal(sql(`SELECT venue FROM gigs WHERE id='${gid}'`),'Concert hall Helsinki')
   assert.equal(sql(`SELECT count(*) FROM gig_dates WHERE gig_id='${gid}'`),'2')
   cases.push({role,port,width,existingDatesAndVenuesPreservedOnCancel:true,noHorizontalOverflow:true});console.log('PASS existing gig',role,width)
  }}finally{sql(`BEGIN; DELETE FROM gigs WHERE id='${gid}'; DELETE FROM gig_types WHERE id='${tid}'; DELETE FROM clients WHERE id='${cid}'; COMMIT;`);await context.close();await auth.auth.signOut({scope:'local'})}
 }}finally{await browser.close()}
 fs.writeFileSync('../amida/review/implementation-gig-existing-pair-20261205.json',JSON.stringify({localOnly:true,disposableLocalFixtures:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
