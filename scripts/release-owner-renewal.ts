import assert from 'node:assert/strict'
import fs from 'node:fs'
import Stripe from 'stripe'
import { prepareOwnerRenewal } from '../lib/stripe-owner-renewal'
import { randomUUID } from 'node:crypto'

async function main() {
  const config = JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json', 'utf8'))
  assert(config.STRIPE_SECRET_KEY.startsWith('sk_test_'))
  const stripe = new Stripe(config.STRIPE_SECRET_KEY, {apiVersion: '2026-01-28.clover'})
  const price = await stripe.prices.retrieve(config.STRIPE_TEAM_MONTHLY_PRICE_ID)
  assert(!price.livemode && price.unit_amount && price.unit_amount > 0)
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: Math.floor(Date.now()/1000), name: 'Amida owner handover test',
  })
  async function advance(to: number) {
    await stripe.testHelpers.testClocks.advance(clock.id, {frozen_time: to})
    for (let i=0; i<90; i++) {
      if ((await stripe.testHelpers.testClocks.retrieve(clock.id)).status === 'ready') return
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
    throw new Error('Stripe clock did not finish')
  }
  try {
    const owner = await stripe.customers.create({test_clock:clock.id})
    const member = await stripe.customers.create({test_clock:clock.id})
    const originalCard = await stripe.paymentMethods.attach('pm_card_visa', {customer:owner.id})
    const old = await stripe.subscriptions.create({customer:owner.id, items:[{price:price.id}], default_payment_method:originalCard.id})
    assert.equal(old.status, 'active')
    const renewal = old.items.data[0].current_period_end
    const offerId = randomUUID()
    const setup = await stripe.setupIntents.create({customer:member.id, payment_method:'pm_card_mastercard',
      payment_method_types:['card'], usage:'off_session', metadata:{offer_id:offerId}, confirm:true})
    assert.equal(setup.status, 'succeeded')
    assert.equal(typeof setup.payment_method, 'string')
    assert.notEqual(setup.payment_method, originalCard.id)
    const offer = {offerId,sourceSubscription:old.id,sourceCustomer:owner.id,successorCustomer:member.id,
      setupIntent:setup.id,priceId:price.id,renewal}
    const replacement = await prepareOwnerRenewal(stripe,offer)
    assert.equal(replacement.status,'trialing')
    assert.equal(replacement.trial_end,renewal)
    assert.equal(replacement.cancel_at_period_end,true)
    assert.equal((await prepareOwnerRenewal(stripe,offer)).id,replacement.id)
    const expiredDuringSwitch = process.argv.includes('--expired-during-switch')
    const interrupted = expiredDuringSwitch || process.argv.includes('--interrupted')
    if (expiredDuringSwitch) await stripe.subscriptions.cancel(old.id,{invoice_now:false,prorate:false})
    if (!interrupted) {
      await stripe.subscriptions.update(old.id,{cancel_at_period_end:true})
      await stripe.subscriptions.update(replacement.id,{cancel_at_period_end:false})
    }
    const invoices = async (customer:string) => (await stripe.invoices.list({customer,limit:10})).data
    assert.deepEqual((await invoices(owner.id)).map(i=>i.amount_paid),[price.unit_amount])
    assert((await invoices(member.id)).every(i=>i.amount_due===0))
    await advance(renewal+1)
    await advance(renewal+7200)
    assert.equal((await stripe.subscriptions.retrieve(old.id)).status,interrupted && !expiredDuringSwitch?'active':'canceled')
    assert.equal((await stripe.subscriptions.retrieve(replacement.id)).status,interrupted?'canceled':'active')
    assert.deepEqual((await invoices(owner.id)).filter(i=>i.amount_due>0).map(i=>i.amount_paid),
      interrupted && !expiredDuringSwitch?[price.unit_amount,price.unit_amount]:[price.unit_amount])
    assert.deepEqual((await invoices(member.id)).filter(i=>i.amount_due>0).map(i=>i.amount_paid),
      interrupted?[]:[price.unit_amount])
    if (expiredDuringSwitch) {
      console.log('Verified boundary: both contracts ended, neither customer charged at renewal. A new payment confirmation is needed to resume.')
      return
    }
    console.log(interrupted?'PASS interrupted: replacement expired, successor never charged, owner renewed once.'
      :'PASS completed: same replacement after retry, one successor renewal, no old-owner renewal.')
  } finally { await stripe.testHelpers.testClocks.del(clock.id) }
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
