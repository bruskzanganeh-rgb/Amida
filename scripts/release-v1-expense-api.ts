import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID, randomBytes, createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const cases=[]
 for(const role of ['free','owner','member']){
  const account=accounts[role],name='TEST v1 expense '+randomUUID(),id=randomUUID(),key='ak_'+randomBytes(32).toString('hex')
  const hash=createHash('sha256').update(key).digest('hex')
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`)
  const currency=sql(`SELECT base_currency FROM companies WHERE id='${company}'`)
  sql(`INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix,scopes) VALUES('${id}','${account.id}','TEST release expense','${hash}','ak_test',ARRAY['write:expenses'])`)
  const post=(overrides:Record<string,unknown>)=>fetch('http://127.0.0.1:3102/api/v1/expenses',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({supplier:name,date:'2026-01-02',amount:30,currency,amount_base:999999,company_id:randomUUID(),...overrides})})
  try{
   const same=await post({});assert.equal(same.status,201,await same.clone().text());const saved=(await same.json()).data;assert.equal(saved.company_id,company);assert.equal(Number(saved.amount_base),30)
   const foreign=await post({currency:'EUR'});assert.equal(foreign.status,201,await foreign.clone().text());const converted=(await foreign.json()).data;assert.equal(converted.currency,'EUR');assert.equal(Number(converted.amount_base),324.26)
   assert.equal((await post({gig_id:randomUUID()})).status,404)
   assert.equal((await post({date:'2026-02-31'})).status,400)
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'2')
   cases.push({role,realApiKey:true,companyVerified:true,forgedBaseIgnored:true,historicEurSekBase:324.26,missingGigRejected:true,invalidDateRejected:true});console.log('PASS v1 expense',role)
  }finally{sql(`DELETE FROM expenses WHERE supplier='${name}'; DELETE FROM api_keys WHERE id='${id}'`)}
 }
 fs.writeFileSync('../amida/review/implementation-v1-expense-live-20261204.json',JSON.stringify({localOnly:true,noFilesOrMailOrCharges:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
