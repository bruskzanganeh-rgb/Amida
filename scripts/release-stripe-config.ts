/** Prepare only verified Stripe TEST credentials for the isolated local app. */
import fs from 'node:fs'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { parse } from 'dotenv'
import Stripe from 'stripe'

async function main() {
  const source = parse(fs.readFileSync('../amida/.env.local'))
  assert(source.STRIPE_SECRET_KEY?.startsWith('sk_test_'), 'Only Stripe TEST is permitted')
  const stripe = new Stripe(source.STRIPE_SECRET_KEY, {apiVersion: '2026-01-28.clover'})
  const target: Record<string,string> = { STRIPE_SECRET_KEY: source.STRIPE_SECRET_KEY }
  for (const plan of ['PRO', 'TEAM']) for (const period of ['MONTHLY', 'YEARLY']) {
    const name = `STRIPE_${plan}_${period}_PRICE_ID`
    const id = source[name] || source[`NEXT_PUBLIC_${name}`]
    assert(id, `Missing test price: ${name}`)
    const price = await stripe.prices.retrieve(id)
    assert(!price.livemode && price.active && price.recurring, 'Requires active recurring TEST price')
    let selected = id
    if (period === 'MONTHLY') {
      const amount = plan === 'PRO' ? 7900 : 12900
      assert(price.currency === 'sek' && price.recurring.interval === 'month' && price.recurring.interval_count === 1)
      if (price.unit_amount !== amount) {
        assert(typeof price.product === 'string' && price.billing_scheme === 'per_unit' && price.recurring.usage_type === 'licensed')
        const key = `amida_test_${plan.toLowerCase()}_monthly_sek_${amount}`
        const previous = await stripe.prices.list({ lookup_keys: [key], limit: 1 })
        const replacement = previous.data[0] || await stripe.prices.create({
          lookup_key: key, product: price.product, currency: 'sek', unit_amount: amount,
          recurring: {interval:'month'}, tax_behavior: price.tax_behavior ?? 'unspecified',
        }, {idempotencyKey: key + '_' + price.product})
        assert(!replacement.livemode && replacement.active && replacement.product === price.product &&
          replacement.currency === 'sek' && replacement.unit_amount === amount && replacement.recurring?.interval === 'month' &&
          replacement.recurring.interval_count === 1 && replacement.tax_behavior === price.tax_behavior)
        target[`STRIPE_${plan}_LEGACY_PRICE_IDS`] = id
        selected = replacement.id
      }
    }
    target[name] = selected
    target[`NEXT_PUBLIC_${name}`] = selected
  }
  // Deliberately never import a deployed webhook secret. This key is local-only.
  const path = '.release-test/.env.local.stripe.json'
  if (fs.existsSync(path)) {
    const previous = JSON.parse(fs.readFileSync(path, 'utf8'))
    assert(typeof previous.STRIPE_WEBHOOK_SECRET === 'string' && previous.STRIPE_WEBHOOK_SECRET.startsWith('whsec_local_'))
    target.STRIPE_WEBHOOK_SECRET = previous.STRIPE_WEBHOOK_SECRET
  } else target.STRIPE_WEBHOOK_SECRET = `whsec_local_${crypto.randomBytes(32).toString('hex')}`
  fs.writeFileSync(path, JSON.stringify(target), {mode:0o600})
  fs.chmodSync(path, 0o600)
  console.log('Verified four recurring TEST prices; saved isolated configuration. No customer or payment created.')
}
main().then(()=>process.exit(0), error=>{console.error(error instanceof Error ? error.message : 'Configuration failed');process.exit(1)})
