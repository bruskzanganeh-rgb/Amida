import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const account=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')).member
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`),id=randomUUID(),nextId=randomUUID(),keyId=randomUUID(),key='ak_'+randomBytes(32).toString('hex')
 const now=new Date(),date=now.toISOString().slice(0,10),nextYear=`${now.getUTCFullYear()+1}-01-01`
 const get=()=>fetch('http://127.0.0.1:3102/api/v1/summary',{headers:{authorization:'Bearer '+key}})
 try{
  sql(`INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix,scopes) VALUES('${keyId}','${account.id}','TEST summary','${createHash('sha256').update(key).digest('hex')}','ak_test',ARRAY['read:gigs','read:invoices','read:expenses']);`)
  let response=await get();assert.equal(response.status,200,await response.clone().text());const before=(await response.json()).data.stats
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${id}','TEST summary','${account.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${id}','TEST summary',0,'${account.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,currency,fee_base,status,user_id,company_id,project_name) VALUES('${id}','${id}','${id}','${date}',30,'EUR',NULL,'accepted','${account.id}','${company}','TEST today'),('${nextId}','${id}','${id}','${nextYear}',999,'EUR',NULL,'accepted','${account.id}','${company}','TEST next year'); COMMIT;`)
  response=await get();assert.equal(response.status,200,await response.clone().text());const body=(await response.json()).data
  assert.equal(body.stats.total_gigs,before.total_gigs+1)
  assert.ok(body.upcoming_gigs.some((g:{id:string})=>g.id===id))
  const oldEur=before.fee_totals.find((t:{currency:string})=>t.currency==='EUR')?.amount||0
  assert.equal(body.stats.fee_totals.find((t:{currency:string})=>t.currency==='EUR').amount,oldEur+30)
  assert.equal(body.stats.total_fees,null)
  sql(`UPDATE api_keys SET scopes=ARRAY['read:gigs'] WHERE id='${keyId}'`)
  assert.equal((await get()).status,403)
  fs.writeFileSync('../amida/review/implementation-summary-live-20261204.json',JSON.stringify({localOnly:true,realApiKeyAndDatabase:true,todayIncluded:true,nextYearExcludedFromYearStats:true,separateEurFee:true,limitedKeyDenied:true,cleanup:'finally'},null,2))
  console.log('PASS summary real key, currency, dates and scopes')
 }finally{
  sql(`DELETE FROM api_keys WHERE id='${keyId}'; DELETE FROM gigs WHERE id IN ('${id}','${nextId}'); DELETE FROM gig_types WHERE id='${id}'; DELETE FROM clients WHERE id='${id}';`)
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
