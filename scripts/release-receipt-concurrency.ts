import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createServerClient} from '@supabase/ssr'
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const evidence=[]
 for(const role of ['free','owner','member']){
  const account=accounts[role],name='TEST receipt concurrency '+randomUUID(),requestId=randomUUID();const jar=new Map<string,string>()
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`)
  const currency=sql(`SELECT base_currency FROM companies WHERE id='${company}'`)
  const post=async(overrides:Record<string,string>)=>{const form=new FormData();for(const [k,v] of Object.entries({request_id:requestId,supplier:name,date:'2026-12-01',amount:'30',amount_base:'999999',currency,forceSave:'false',...overrides}))form.set(k,v);return fetch('http://127.0.0.1:3102/api/expenses/create-with-receipt',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:form})}
  try{
   const responses=await Promise.all(Array.from({length:6},()=>post({})))
   const ids=[]
   for(const res of responses){assert.equal(res.status,200,await res.clone().text());const body=await res.json();assert.equal(body.success,true);assert.equal(body.expense.company_id,company);assert.equal(Number(body.expense.amount_base),30);ids.push(body.expense.id)}
   assert.equal(new Set(ids).size,1)
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'1')
   const replay=await post({forceSave:'false'});assert.equal(replay.status,200);const replayBody=await replay.json();assert.equal(replayBody.success,true);assert.equal(replayBody.expense.id,ids[0])
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'1')
   const duplicate=await post({request_id:randomUUID()});assert.equal(duplicate.status,200);assert.equal((await duplicate.json()).isDuplicate,true)
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'1')
   evidence.push({role,concurrentRequests:6,duplicateCheckEnabled:true,otherRequestWarns:true,sameExpenseId:true,oneDatabaseRow:true,replayWithoutForceSave:true,realApiAndDatabase:true,noFileOrExternalRate:true});console.log('PASS concurrent receipt API',role)

  }finally{sql(`DELETE FROM expenses WHERE supplier='${name}'`);await auth.auth.signOut({scope:'local'})}
 }
 fs.writeFileSync('../amida/review/implementation-receipt-concurrency-20261204.json',JSON.stringify({localOnly:true,cases:evidence},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
