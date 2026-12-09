import fs from 'node:fs'
import Stripe from 'stripe'
const c=JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json','utf8'))
const stripe=new Stripe(c.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
async function main(){for(const plan of ['PRO','TEAM'])for(const period of ['MONTHLY','YEARLY']){const p=await stripe.prices.retrieve(c[`STRIPE_${plan}_${period}_PRICE_ID`]);console.log(JSON.stringify({plan,configuredPeriod:period,actualInterval:p.recurring?.interval,intervalCount:p.recurring?.interval_count,amount:p.unit_amount,currency:p.currency,test:!p.livemode}))}}
main().then(()=>process.exit(0),()=>process.exit(1))
