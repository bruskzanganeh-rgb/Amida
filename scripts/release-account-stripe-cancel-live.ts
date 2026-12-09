import fs from 'node:fs'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import Stripe from 'stripe'
import {cancelTrackedSubscriptionForDeletion} from '../lib/account-deletion-stripe'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json','utf8'))
 assert.ok(config.STRIPE_SECRET_KEY.startsWith('sk_test_'),'Stripe TEST only')
 const stripe=new Stripe(config.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
 const price=await stripe.prices.retrieve(config.STRIPE_PRO_MONTHLY_PRICE_ID);assert.equal(price.livemode,false)
 const cases=[]
 for(const scheduled of [false,true]){
  const customer=await stripe.customers.create({name:'Amida disposable deletion TEST',metadata:{purpose:'account-delete-test',run:randomUUID()}})
  assert.equal(customer.livemode,false)
  let subscription:Stripe.Subscription|undefined
  try{
   subscription=await stripe.subscriptions.create({customer:customer.id,items:[{price:price.id}],trial_period_days:7,metadata:{purpose:'account-delete-test'}})
   assert.equal(subscription.livemode,false);assert.equal(subscription.status,'trialing')
   const schedule=scheduled?await stripe.subscriptionSchedules.create({from_subscription:subscription.id}):null
   const before=await stripe.invoices.list({customer:customer.id,limit:100})
   const expected={subscriptionId:subscription.id,customerId:customer.id}
   assert.equal((await cancelTrackedSubscriptionForDeletion(stripe,expected)).status,'canceled')
   assert.equal((await cancelTrackedSubscriptionForDeletion(stripe,expected)).status,'canceled')
   const after=await stripe.invoices.list({customer:customer.id,limit:100})
   assert.deepEqual(after.data.map(i=>i.id).sort(),before.data.map(i=>i.id).sort())
   assert.equal((await stripe.paymentIntents.list({customer:customer.id,limit:100})).data.length,0)
   const scheduleStatus=schedule?(await stripe.subscriptionSchedules.retrieve(schedule.id)).status:null
   if(schedule) assert.equal(scheduleStatus,'canceled')
   cases.push({scheduled,status:'canceled',retryConfirmed:true,noNewInvoice:true,noPaymentIntent:true,scheduleStatus})
   console.log('PASS Stripe TEST account cancellation',scheduled?'scheduled':'standalone')
  }finally{
   if(subscription && (await stripe.subscriptions.retrieve(subscription.id)).status!=='canceled')await stripe.subscriptions.cancel(subscription.id,{invoice_now:false,prorate:false})
   await stripe.customers.del(customer.id)
  }
 }
 fs.writeFileSync('../amida/review/implementation-account-stripe-cancel-live-20261204.json',JSON.stringify({stripeTestOnly:true,realStripeApi:true,noPaymentMethod:true,disposableCustomersRemoved:true,notConnectedToAccountDeletionEndpoint:true,cases,remaining:['Persist deletion progress','Reconcile other subscriptions/checkout/invoice objects','Storage/database/auth deletion','Apple cancellation verification']},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
