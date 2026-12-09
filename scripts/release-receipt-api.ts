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
  const account=accounts[role],name='TEST receipt API '+randomUUID();const jar=new Map<string,string>()
  const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
  const company=sql(`SELECT company_id FROM company_members WHERE user_id='${account.id}' AND removed_at IS NULL`)
  const currency=sql(`SELECT base_currency FROM companies WHERE id='${company}'`)
  const post=async(overrides:Record<string,string>)=>{const form=new FormData();for(const [k,v] of Object.entries({supplier:name,date:'2026-12-01',amount:'30',amount_base:'999999',currency,forceSave:'true',...overrides}))form.set(k,v);return fetch('http://127.0.0.1:3102/api/expenses/create-with-receipt',{method:'POST',headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')},body:form})}
  try{
   for(const amount of ['30','0']){const res=await post({amount});assert.equal(res.status,200,await res.clone().text());const body=await res.json();assert.equal(Number(body.expense.amount_base),Number(amount));assert.equal(body.expense.company_id,company);assert.equal(sql(`SELECT amount_base FROM expenses WHERE id='${body.expense.id}'`),`${amount}.00`)}
   for(const bad of [{amount:'Infinity'},{amount:'30oops'},{currency:''},{date:'2026-02-31'}] as Record<string,string>[])assert.equal((await post(bad)).status,400)
   assert.equal(sql(`SELECT count(*) FROM expenses WHERE supplier='${name}'`),'2')
   evidence.push({role,realApiAndDatabase:true,forgedBaseAmountIgnored:true,zeroPreserved:true,companyCorrect:true,fourInvalidRequestsRejected:true,noFileOrExternalRate:true});console.log('PASS receipt API',role)
  }finally{sql(`DELETE FROM expenses WHERE supplier='${name}'`);await auth.auth.signOut({scope:'local'})}
 }
 fs.writeFileSync('../amida/review/implementation-receipt-api-20261204.json',JSON.stringify({localOnly:true,cases:evidence},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
