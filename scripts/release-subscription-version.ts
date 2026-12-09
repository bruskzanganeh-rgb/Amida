import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {saveStripeEvent} from '../lib/save-stripe-event'
import {saveSubscription} from '../lib/save-subscription'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 process.env.NEXT_PUBLIC_SUPABASE_URL=config.API_URL
 process.env.SUPABASE_SERVICE_ROLE_KEY=config.SERVICE_ROLE_KEY
 const db=createClient(config.API_URL,config.SERVICE_ROLE_KEY)
 const user=accounts.free.id
 const read=async()=>{const {data,error}=await db.from('subscriptions').select('updated_at,cancel_at_period_end,stripe_event_created').eq('user_id',user).single();assert.ifError(error);assert(data);return data}
 const before=await read()
 try{
  await saveSubscription(user,{cancel_at_period_end:!before.cancel_at_period_end},before.updated_at)
  const newer=await read();assert.notEqual(newer.updated_at,before.updated_at)
  await assert.rejects(saveSubscription(user,{cancel_at_period_end:before.cancel_at_period_end},before.updated_at))
  await assert.rejects(saveStripeEvent(db,{userId:user,expectedUpdatedAt:before.updated_at},
   {cancel_at_period_end:before.cancel_at_period_end},Math.max(before.stripe_event_created+1,Math.floor(Date.now()/1000))))
  assert.equal((await read()).cancel_at_period_end,!before.cancel_at_period_end)
  console.log('PASS: stale Stripe event snapshot cannot overwrite the newer local DB version')
  await saveSubscription(user,{cancel_at_period_end:before.cancel_at_period_end},newer.updated_at)
  assert.equal((await read()).cancel_at_period_end,before.cancel_at_period_end)
  console.log('PASS: actual local DB rejects stale version, preserves newer change, permits fresh retry')
 }finally{
  await saveSubscription(user,{cancel_at_period_end:before.cancel_at_period_end})
  console.log('Restored synthetic account cancellation flag; no Stripe calls')
 }
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Version check failed');process.exitCode=1})
