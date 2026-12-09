import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'));assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'));const cases=[]
 for(const role of ['free','owner','member']){
  const jar=new Map<string,string>();const auth=createServerClient(config.API_URL,config.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email:accounts[role].email,password:accounts[role].password})).error)
  try{
   const response=await fetch('http://127.0.0.1:3102/api/exchange-rate?from=EUR&to=SEK&date=2026-01-02',{headers:{cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
   assert.equal(response.status,200);const {rate}=await response.json();assert.ok(rate>0)
   const cached=await auth.from('exchange_rates').select('rate,source,user_id').eq('base_currency','EUR').eq('target_currency','SEK').eq('date','2026-01-02').single();assert.ifError(cached.error);assert.equal(Number(cached.data.rate),rate);assert.equal(cached.data.source,'frankfurter_verified_v1');assert.equal(cached.data.user_id,null)
   for(const query of [auth.from('exchange_rates').insert({base_currency:'EUR',target_currency:'SEK',date:'1900-01-01',rate:999,source:'frankfurter_verified_v1',user_id:accounts[role].id}),auth.from('exchange_rates').update({rate:999}).eq('date','2026-01-02'),auth.from('exchange_rates').delete().eq('date','2026-01-02')]){const result=await query;assert.equal(result.error?.code,'42501')}
   cases.push({role,realProxyAndProvider:true,verifiedCacheReadable:true,serverOwnsCache:true,clientInsertUpdateDeleteDenied:true,rate});console.log('PASS cache access',role)
  }finally{await auth.auth.signOut({scope:'local'})}
 }
 fs.writeFileSync('../amida/review/implementation-currency-cache-access-20261204.json',JSON.stringify({localOnly:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
