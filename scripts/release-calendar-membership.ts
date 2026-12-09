import fs from 'node:fs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')),results=[]
 for(const role of ['free','owner','member']){
  const id=accounts[role].id,token=sql(`SELECT calendar_token FROM company_settings WHERE user_id='${id}'`);assert.ok(token)
  const url=`http://127.0.0.1:3102/api/calendar/feed?user=${id}&token=${token}`
  for(const scope of ['personal','shared']){
   const response=await fetch(url+'&scope='+scope);assert.equal(response.status,200)
   assert.ok((await response.text()).includes('BEGIN:VCALENDAR'))
  }
  assert.equal((await fetch(`http://127.0.0.1:3102/api/calendar/feed?user=${id}&token=invalid`)).status,403)
  results.push({role,activePersonalAndSharedFeed:true,invalidTokenDenied:true})
  if(role==='member'){
   assert.equal(sql(`SELECT removed_at IS NULL FROM company_members WHERE user_id='${id}'`),'t')
   try{
    sql(`UPDATE company_members SET removed_at=now() WHERE user_id='${id}'`)
    for(const scope of ['personal','shared'])assert.equal((await fetch(url+'&scope='+scope)).status,403)
   }finally{sql(`UPDATE company_members SET removed_at=NULL WHERE user_id='${id}'`)}
   assert.equal((await fetch(url)).status,200)
  }
 }
 fs.writeFileSync('../amida/review/implementation-calendar-membership-20261204.json',JSON.stringify({localOnly:true,testMembershipRestored:true,removedMemberBothScopesDenied:true,tokenNotRecorded:true,cases:results},null,2))
 console.log('PASS calendar membership: three roles, revoked member, restored member')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
