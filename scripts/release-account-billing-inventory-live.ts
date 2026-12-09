import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { inspectAccountDeletionBilling } from '../lib/account-deletion-billing-inventory'
import { cancelTrackedSubscriptionForDeletion } from '../lib/account-deletion-stripe'
async function main() {
 const config = JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json','utf8'))
 assert.ok(config.STRIPE_SECRET_KEY.startsWith('sk_test_'))
 const stripe = new Stripe(config.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
 const price = await stripe.prices.retrieve(config.STRIPE_PRO_MONTHLY_PRICE_ID); assert.equal(price.livemode,false)
 const user = 'disposable-test-'+randomUUID()
 const customer = await stripe.customers.create({name:'Amida deletion inventory TEST',metadata:{user_id:user,purpose:'release-deletion-inventory'}})
 assert.equal(customer.livemode,false); assert.equal(customer.email,null)
 let sub:Stripe.Subscription|undefined, session:Stripe.Checkout.Session|undefined, payment:Stripe.PaymentIntent|undefined, item:Stripe.InvoiceItem|undefined, invoice:Stripe.Invoice|undefined
 const cleanup = async () => {
  if(session && (await stripe.checkout.sessions.retrieve(session.id)).status==='open') await stripe.checkout.sessions.expire(session.id)
  if(payment && !['canceled','succeeded'].includes((await stripe.paymentIntents.retrieve(payment.id)).status)) await stripe.paymentIntents.cancel(payment.id)
  if(invoice && (await stripe.invoices.retrieve(invoice.id)).status==='draft') { await stripe.invoices.del(invoice.id); invoice=undefined }
  if(item) { await stripe.invoiceItems.del(item.id); item=undefined }
  if(sub) await cancelTrackedSubscriptionForDeletion(stripe,{customerId:customer.id,subscriptionId:sub.id})
 }
 let kinds:string[]=[]
 try {
  assert.equal((await inspectAccountDeletionBilling(stripe,user,customer.id)).clear,true)
  await assert.rejects(inspectAccountDeletionBilling(stripe,'wrong-user',customer.id),/ownership/)
  sub = await stripe.subscriptions.create({customer:customer.id,items:[{price:price.id}],trial_period_days:7})
  await stripe.subscriptionSchedules.create({from_subscription:sub.id})
  session = await stripe.checkout.sessions.create({customer:customer.id,mode:'subscription',line_items:[{price:price.id,quantity:1}],success_url:'http://localhost:3102/settings',cancel_url:'http://localhost:3102/settings'})
  payment = await stripe.paymentIntents.create({customer:customer.id,amount:500,currency:'sek',confirm:false})
  item = await stripe.invoiceItems.create({customer:customer.id,amount:500,currency:'sek',description:'Disposable pending item TEST'})
  invoice = await stripe.invoices.create({customer:customer.id,auto_advance:false,pending_invoice_items_behavior:'exclude'})
  const inventory = await inspectAccountDeletionBilling(stripe,user,customer.id)
  kinds = [...new Set(inventory.outstanding.map(x=>x.kind))].sort()
  assert.deepEqual(kinds,['checkout','invoice','invoice_item','payment','schedule','subscription'])
  assert.equal(inventory.clear,false)
  await cleanup()
  assert.equal((await inspectAccountDeletionBilling(stripe,user,customer.id)).clear,true)
  assert.equal((await stripe.charges.list({customer:customer.id,limit:100})).data.length,0)
  console.log('PASS Stripe TEST six outstanding billing kinds, ownership rejection and cleared retry; no charges')
 } finally {
  await cleanup()
  await stripe.customers.del(customer.id)
 }
 fs.writeFileSync('../amida/review/implementation-account-billing-inventory-live-20261204.json',JSON.stringify({stripeTestOnly:true,realStripeApi:true,noEmail:true,noPaymentMethod:true,noCharges:true,disposableCustomerDeleted:true,kinds,emptyCustomerClear:true,wrongUserDenied:true,unresolvedObjectsDetected:true,clearedAfterExplicitTestCleanup:true,notConnectedToDeletionEndpoint:true,limits:['Pagination across multiple Stripe pages not exercised','No customer debt waived; only synthetic draft invoice/item deleted','Whole account deletion still incomplete']},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
