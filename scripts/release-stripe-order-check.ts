import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { saveStripeEvent } from '../lib/save-stripe-event'
async function main() {
 const config=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 assert.equal(config.API_URL,'http://127.0.0.1:58321')
 const client=createClient(config.API_URL,config.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const userId=accounts.free.id
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 assert.equal(sql(`SELECT plan||':'||stripe_event_created FROM subscriptions WHERE user_id='${userId}'`),'free:0')
 try {
  await saveStripeEvent(client,{userId},{plan:'pro'},200)
  await saveStripeEvent(client,{userId},{plan:'free'},100)
  assert.equal(sql(`SELECT plan||':'||stripe_event_created FROM subscriptions WHERE user_id='${userId}'`),'pro:200')
  await Promise.all([saveStripeEvent(client,{userId},{plan:'team'},400),saveStripeEvent(client,{userId},{plan:'free'},300)])
  assert.equal(sql(`SELECT plan||':'||stripe_event_created FROM subscriptions WHERE user_id='${userId}'`),'team:400')
  await assert.rejects(saveStripeEvent(client,{userId,subscriptionId:'wrong'},{plan:'free'},500))
  console.log('PASS: stale and concurrent older events cannot overwrite newer state; unmatched current write rejects')
  fs.writeFileSync('../amida/review/implementation-stripe-order-20261204.json',JSON.stringify({local_only:true,real_save_helper:true,old_event_ignored:true,concurrent_newest_wins:true,unmatched_write_rejected:true,remaining:['Real Stripe test delivery','Same-second concurrent retrieval requires further verification','Checkout session reuse']},null,2))
 } finally {sql(`UPDATE subscriptions SET plan='free',stripe_event_created=0 WHERE user_id='${userId}'`)}
}
main().catch(error=>{console.error(error);process.exitCode=1})
