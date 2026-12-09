import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {chromium,expect} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${accounts.owner.id}' AND removed_at IS NULL`)
 const original=sql(`SELECT gig_visibility FROM companies WHERE id='${company}'`);assert.ok(['personal','shared'].includes(original))
 const type=sql(`SELECT id FROM gig_types WHERE company_id='${company}' LIMIT 1`)
 const fixtures=['owner','member'].map(role=>({role,id:randomUUID(),name:'TESTVIS'+randomUUID()})),cases=[]
 const preferences=JSON.parse(sql(`SELECT json_agg(json_build_object('id',user_id,'mine',show_only_my_data)) FROM company_settings WHERE user_id IN ('${accounts.owner.id}','${accounts.member.id}')`))
 const browser=await chromium.launch({headless:true})
 try{
  sql(`UPDATE company_settings SET show_only_my_data=false WHERE user_id IN ('${accounts.owner.id}','${accounts.member.id}')`)
  for(const f of fixtures)sql(`INSERT INTO gigs(id,user_id,company_id,gig_type_id,date,status,currency,fee,project_name) VALUES('${f.id}','${accounts[f.role].id}','${company}','${type}','2026-12-29','accepted','SEK',100,'${f.name}'); INSERT INTO gig_dates(gig_id,user_id,date) VALUES('${f.id}','${accounts[f.role].id}','2026-12-29')`)
  for(const mode of ['shared','personal']){
   sql(`UPDATE companies SET gig_visibility='${mode}' WHERE id='${company}'`)
   for(const role of ['owner','member'])for(const width of [390,1440]){
    const jar=new Map<string,string>(),auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
    assert.ifError((await auth.auth.signInWithPassword({email:accounts[role].email,password:accounts[role].password})).error)
    const context=await browser.newContext({viewport:{width,height:900}})
    try{
     await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
     const page=await context.newPage();await page.goto('http://127.0.0.1:3102/gigs',{waitUntil:'networkidle',timeout:60000})
     for(const pass of ['initial','reload']){
      if(pass==='reload')await page.reload({waitUntil:'networkidle'})
      await expect(page.getByText(fixtures.find(f=>f.role===role)!.name,{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:20000})
      const other=page.getByText(fixtures.find(f=>f.role!==role)!.name,{exact:true})
      if(mode==='shared')await expect(other.filter({visible:true}).first()).toBeVisible();else await expect(other).toHaveCount(0)
     }
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
     cases.push({mode,role,width,ownVisible:true,otherVisible:mode==='shared',sameAfterReload:true,noHorizontalOverflow:true})
     console.log('PASS visibility',mode,role,width)
    }finally{await context.close();await auth.auth.signOut({scope:'local'})}
   }
  }
 }finally{
  await browser.close()
  sql(`DELETE FROM gigs WHERE id IN (${fixtures.map(f=>"'"+f.id+"'").join(',')}); UPDATE companies SET gig_visibility='${original}' WHERE id='${company}'`)
  for(const p of preferences)sql(`UPDATE company_settings SET show_only_my_data=${p.mine===null?'NULL':p.mine?'true':'false'} WHERE user_id='${p.id}'`)
 }
 fs.writeFileSync('../amida/review/implementation-business-visibility-browser-20261205.json',JSON.stringify({localOnly:true,fixturesRemoved:true,visibilityAndPreferencesRestored:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
