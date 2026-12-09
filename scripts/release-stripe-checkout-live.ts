import fs from 'node:fs'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { parse } from 'dotenv'
import Stripe from 'stripe'
import { createOrReuseCheckout } from '../lib/stripe-checkout'
async function main(){
 const env=parse(fs.readFileSync('../amida/.env.local'))
 assert(env.STRIPE_SECRET_KEY?.startsWith('sk_test_'),'Only Stripe test key permitted')
 const stripe=new Stripe(env.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
 const price=env.STRIPE_PRO_MONTHLY_PRICE_ID||env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID
 assert(price)
 const verified=await stripe.prices.retrieve(price);assert.equal(verified.livemode,false);assert.equal(verified.active,true)
 const run=crypto.randomUUID()
 const customer=await stripe.customers.create({name:'Amida isolated checkout test',metadata:{purpose:'release-checkout-test',run}})
 assert.equal(customer.livemode,false)
 try {
  const params={customer:customer.id,mode:'subscription' as const,line_items:[{price,quantity:1}],success_url:'http://localhost:3102/settings?test=success',cancel_url:'http://localhost:3102/settings?test=cancel'}
  const results=await Promise.allSettled([createOrReuseCheckout(stripe,params,run),createOrReuseCheckout(stripe,params,run)])
  const completed=results.filter((r):r is PromiseFulfilledResult<Stripe.Checkout.Session>=>r.status==='fulfilled')
  assert(completed.length>=1)
  for(const r of results) if(r.status==='rejected') assert.equal(r.reason.code,'idempotency_key_in_use')
  const retried=await createOrReuseCheckout(stripe,params,run)
  assert(completed.every(r=>r.value.id===retried.id))
  assert.equal((await stripe.checkout.sessions.list({customer:customer.id,status:'open'})).data.length,1)
  // Simulate older duplicate sessions from the previous app and consolidate them.
  await stripe.checkout.sessions.create(params)
  await createOrReuseCheckout(stripe,params,run)
  assert.equal((await stripe.checkout.sessions.list({customer:customer.id,status:'open'})).data.length,1)
  console.log('PASS Stripe TEST: concurrent starts/retry and historical duplicates leave exactly one open checkout; no payment submitted')
  fs.writeFileSync('../amida/review/implementation-stripe-checkout-live-20261204.json',JSON.stringify({test_mode:true,real_stripe_api:true,concurrent_start_one_session:true,retry_reuses_session:true,historical_duplicates_consolidated:true,payment_submitted:false,remaining:['Paid checkout/webhook chain','Plan change and cancellation lifecycle','Conflict error UI']},null,2))
 } finally {
  for await (const session of stripe.checkout.sessions.list({customer:customer.id,status:'open',limit:100})) await stripe.checkout.sessions.expire(session.id)
  await stripe.customers.del(customer.id)
  console.log('Cleaned up isolated test customer and open sessions')
 }
}
main().catch(error=>{console.error(error instanceof Error ? error.message : 'Stripe test failed');process.exitCode=1})
