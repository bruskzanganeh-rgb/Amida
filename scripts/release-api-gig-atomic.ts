import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8')),results=[]
 for(const role of ['free','owner','member']){
  const user=accounts[role].id,company=sql(`SELECT company_id FROM company_members WHERE user_id='${user}' AND removed_at IS NULL`)
  const type=sql(`SELECT id FROM gig_types WHERE company_id='${company}' LIMIT 1`),client=sql(`SELECT id FROM clients WHERE company_id='${company}' LIMIT 1`)
  assert.ok(type&&client)
  const prefix='TEST API atomic '+randomUUID(),kid=randomUUID(),secret='ak_'+randomBytes(32).toString('hex'),hash=createHash('sha256').update(secret).digest('hex')
  const body={gig_type_id:type,client_id:client,status:'accepted',currency:'SEK',fee:1250,travel_expense:100,venue:'TEST venue',project_name:prefix,notes:'TEST note',invoice_notes:'TEST invoice note',dates:['2026-12-30','2026-12-29']}
  const post=async(payload:unknown)=>fetch('http://127.0.0.1:3102/api/v1/gigs',{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(payload)})
  try{
   sql(`INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix,scopes) VALUES('${kid}','${user}','${prefix}','${hash}','TEST',ARRAY['read:gigs','write:gigs']); CREATE FUNCTION public.release_fail_api_date() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM gigs WHERE id=NEW.gig_id AND project_name='${prefix}') THEN RAISE EXCEPTION 'TEST date failure' USING ERRCODE='P0004'; END IF; RETURN NEW; END $$; CREATE TRIGGER release_fail_api_date AFTER INSERT ON gig_dates FOR EACH ROW EXECUTE FUNCTION public.release_fail_api_date();`)
   const failed=await post(body);assert.equal(failed.status,500,'Controlled date failure must not succeed')
   assert.equal(sql(`SELECT count(*) FROM gigs WHERE project_name='${prefix}'`),'0')
   sql('DROP TRIGGER release_fail_api_date ON gig_dates; DROP FUNCTION public.release_fail_api_date()')
   const response=await post(body);assert.equal(response.status,201,'Atomic create succeeds')
   const result=await response.json(),gig=result.data
   assert.ok(gig?.id);assert.equal(gig.user_id,user);assert.equal(gig.company_id,company);assert.equal(gig.client.id,client);assert.equal(gig.gig_type.id,type)
   assert.deepEqual(gig.gig_dates.map((d:any)=>d.date),['2026-12-29','2026-12-30']);assert.equal(gig.total_days,2);assert.equal(gig.start_date,'2026-12-29');assert.equal(gig.end_date,'2026-12-30');assert.equal(gig.fee,1250);assert.equal(gig.travel_expense,100);assert.equal(gig.invoice_notes,'TEST invoice note')
   assert.equal(sql(`SELECT count(*) FROM gig_dates WHERE gig_id='${gig.id}'`),'2')
   const foreign=sql(`SELECT id FROM gig_types WHERE company_id<>'${company}' LIMIT 1`);assert.ok(foreign)
   assert.equal((await post({...body,gig_type_id:foreign})).status,403,'Foreign related record denied')
   assert.equal((await post({...body,dates:['2026-12-29','2026-12-29']})).status,400,'Duplicate dates rejected')
   assert.equal(sql(`SELECT count(*) FROM gigs WHERE project_name='${prefix}'`),'1','Rejected requests leave no additional parent')
   assert.equal(sql("SELECT has_function_privilege('authenticated','create_api_gig_with_dates(uuid,jsonb,date[])','EXECUTE') OR has_function_privilege('anon','create_api_gig_with_dates(uuid,jsonb,date[])','EXECUTE')"),'f')
   results.push({role,dateFailureReturns500AndLeavesNoParent:true,retryCreatesOneCompleteGig:true,datesSortedAndSummaryCorrect:true,fieldsAndRelationsPreserved:true,foreignReferenceDenied:true,duplicateDatesLeaveNoParent:true,serverOnlyRPC:true})
   console.log('PASS API atomic gig',role)
  }finally{
   sql(`DROP TRIGGER IF EXISTS release_fail_api_date ON gig_dates; DROP FUNCTION IF EXISTS public.release_fail_api_date(); DELETE FROM gigs WHERE project_name='${prefix}'; DELETE FROM api_keys WHERE id='${kid}'`)
  }
 }
 fs.writeFileSync('../amida/review/implementation-api-gig-atomic-20261204.json',JSON.stringify({localOnly:true,testKeysAndGigsRemoved:true,cases:results},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
