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
 const fixtures=['owner','member'].map(role=>({role,id:randomUUID(),name:'TESTCAL'+randomUUID()})),cases=[]
 try{
  for(const f of fixtures)sql(`INSERT INTO gigs(id,user_id,company_id,gig_type_id,date,status,currency,fee,project_name) VALUES('${f.id}','${accounts[f.role].id}','${company}','${type}','2026-12-29','accepted','SEK',100,'${f.name}'); INSERT INTO gig_dates(gig_id,user_id,date) VALUES('${f.id}','${accounts[f.role].id}','2026-12-29')`)
  for(const mode of ['shared','personal']){
   sql(`UPDATE companies SET gig_visibility='${mode}' WHERE id='${company}'`)
   for(const role of ['owner','member']){
    const user=accounts[role].id,token=sql(`SELECT calendar_token FROM company_settings WHERE user_id='${user}'`)
    for(const scope of ['personal','shared']){
     const response=await fetch(`http://127.0.0.1:3102/api/calendar/feed?user=${user}&token=${token}&scope=${scope}`);assert.equal(response.status,200)
     const text=await response.text()
     for(const f of fixtures)assert.equal(text.includes(f.name),f.role===role||(mode==='shared'&&scope==='shared'))
     cases.push({role,mode,scope,correctVisibleEvents:true})
    }
   }
  }
 }finally{
  sql(`DELETE FROM gigs WHERE id IN (${fixtures.map(f=>"'"+f.id+"'").join(',')}); UPDATE companies SET gig_visibility='${original}' WHERE id='${company}'`)
 }
 fs.writeFileSync('../amida/review/implementation-calendar-visibility-20261204.json',JSON.stringify({localOnly:true,fixturesRemoved:true,visibilityRestored:true,cases},null,2));console.log('PASS calendar visibility: 8 cases')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
