import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const fixtures=['free','owner','member'].map(role=>({role,user:accounts[role].id,company:sql(`SELECT company_id FROM company_members WHERE user_id='${accounts[role].id}' AND removed_at IS NULL`),id:randomUUID()}))
 const member=fixtures[2],owner=fixtures[1],foreign=fixtures[0],name='TEST API access '+randomUUID(),keyId=randomUUID(),key='ak_'+randomBytes(32).toString('hex')
 const prior=sql(`SELECT gig_visibility FROM companies WHERE id='${member.company}'`)
 const post=(gig:string)=>fetch('http://127.0.0.1:3102/api/v1/expenses',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({date:'2026-01-02',supplier:name,amount:30,currency:'SEK',gig_id:gig})})
 const get=()=>fetch('http://127.0.0.1:3102/api/v1/expenses?limit=500',{headers:{authorization:'Bearer '+key}})
 try{
  for(const f of fixtures)sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${f.id}','${name}','${f.user}','${f.company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${f.id}','TEST type',0,'${f.user}','${f.company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id,project_name) VALUES('${f.id}','${f.id}','${f.id}','2026-12-10',100,'accepted','${f.user}','${f.company}','${name}'); COMMIT;`)
  sql(`INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix,scopes) VALUES('${keyId}','${member.user}','TEST expense access','${createHash('sha256').update(key).digest('hex')}','ak_test',ARRAY['read:expenses','write:expenses']); UPDATE companies SET gig_visibility='shared' WHERE id='${member.company}'`)
  assert.equal((await post(owner.id)).status,201)
  assert.equal((await post(foreign.id)).status,404)
  let response=await get();assert.equal(response.status,200,await response.clone().text());let expenses=(await response.json()).data.expenses.filter((e:{supplier:string})=>e.supplier===name);assert.equal(expenses[0].gig.id,owner.id)
  sql(`UPDATE companies SET gig_visibility='personal' WHERE id='${member.company}'`)
  assert.equal((await post(owner.id)).status,404)
  assert.equal((await post(member.id)).status,201)
  response=await get();assert.equal(response.status,200,await response.clone().text());expenses=(await response.json()).data.expenses.filter((e:{supplier:string})=>e.supplier===name)
  assert.equal(expenses.find((e:{gig_id:string})=>e.gig_id===owner.id).gig,null)
  assert.equal(expenses.find((e:{gig_id:string})=>e.gig_id===member.id).gig.id,member.id)
  sql(`UPDATE company_members SET removed_at=now() WHERE user_id='${member.user}' AND company_id='${member.company}'`)
  assert.equal((await get()).status,403);assert.equal((await post(member.id)).status,403)
  assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'2')
  fs.writeFileSync('../amida/review/implementation-v1-expense-access-20261204.json',JSON.stringify({localOnly:true,realApiAndDatabase:true,sharedColleagueAllowed:true,otherCompanyRejected:true,personalColleagueRejected:true,ownPersonalAllowed:true,hiddenLinkedDetailsRedacted:true,removedMemberReadAndWriteDenied:true,cleanup:'finally restores visibility/membership and deletes fixtures and key'},null,2))
  console.log('PASS shared/personal/cross-company/removed-member API access')
 }finally{
  sql(`UPDATE company_members SET removed_at=NULL WHERE user_id='${member.user}' AND company_id='${member.company}'; UPDATE companies SET gig_visibility='${prior}' WHERE id='${member.company}'; DELETE FROM expenses WHERE supplier='${name}'; DELETE FROM api_keys WHERE id='${keyId}'`)
  for(const f of fixtures)sql(`DELETE FROM gigs WHERE id='${f.id}'; DELETE FROM gig_types WHERE id='${f.id}'; DELETE FROM clients WHERE id='${f.id}'`)
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
