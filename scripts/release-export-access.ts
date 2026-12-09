import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createServerClient} from '@supabase/ssr'
import JSZip from 'jszip'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')),member=accounts.member,owner=accounts.owner
 const company=sql(`SELECT company_id FROM company_members WHERE user_id='${member.id}' AND removed_at IS NULL`),prior=sql(`SELECT gig_visibility FROM companies WHERE id='${company}'`),id=randomUUID()
 const jar=new Map<string,string>()
 const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:member.email,password:member.password})).error)
 const get=(format:string)=>fetch(`http://127.0.0.1:3102/api/expenses/export?ids=${id}&format=${format}`,{headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
 try{
  sql(`BEGIN; INSERT INTO clients(id,name,user_id,company_id) VALUES('${id}','TEST export','${owner.id}','${company}'); INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) VALUES('${id}','TEST export',0,'${owner.id}','${company}'); INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id,project_name) VALUES('${id}','${id}','${id}','2026-12-10',100,'accepted','${owner.id}','${company}','TEST SECRET PROJECT'); INSERT INTO expenses(id,date,supplier,amount,currency,amount_base,user_id,company_id,gig_id) VALUES('${id}','2026-12-04','TEST export',30,'EUR',NULL,'${owner.id}','${company}','${id}'); UPDATE companies SET gig_visibility='personal' WHERE id='${company}'; COMMIT;`)
  for(const [visibility,expected] of [['personal',false],['shared',true]] as const){
   sql(`UPDATE companies SET gig_visibility='${visibility}' WHERE id='${company}'`)
   const response=await get('zip');assert.equal(response.status,200,await response.clone().text())
   const zip=await JSZip.loadAsync(await response.arrayBuffer()),file=Object.values(zip.files).find(f=>f.name.endsWith('.csv'))!
   const csv=await file.async('string');assert.equal(csv.includes('TEST SECRET PROJECT'),expected);assert.ok(csv.includes('"30";"EUR";"";'))
  }
  sql(`UPDATE company_members SET removed_at=now() WHERE user_id='${member.id}' AND company_id='${company}'`)
  assert.equal((await get('individual')).status,403)
  fs.writeFileSync('../amida/review/implementation-export-access-live-20261204.json',JSON.stringify({localOnly:true,realDatabaseAndRoute:true,companyReceiptExportAllowed:true,personalGigNotLeakedToCsv:true,sharedGigPreserved:true,missingConversionEmpty:true,removedMemberDenied:true,cleanup:'finally'},null,2))
  console.log('PASS real export access: personal/shared/removed member')
 }finally{
  sql(`UPDATE company_members SET removed_at=NULL WHERE user_id='${member.id}' AND company_id='${company}'; UPDATE companies SET gig_visibility='${prior}' WHERE id='${company}'; DELETE FROM expenses WHERE id='${id}'; DELETE FROM gigs WHERE id='${id}'; DELETE FROM gig_types WHERE id='${id}'; DELETE FROM clients WHERE id='${id}';`)
  await auth.auth.signOut({scope:'local'})
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
