import { startCheckoutListener } from './release-stripe-event-listener'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { chromium, expect, devices, type Locator } from '@playwright/test'
import {formatBillingPrice} from '../lib/billing-prices'
import {createClient} from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
async function main(){
 const config=JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json','utf8'))
 const local=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 const business=process.argv.includes('--business')
 const accounts=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.accounts.json','utf8'))
 const account=accounts[business?'owner':'free']
 assert.equal(local.API_URL,'http://127.0.0.1:58321');assert(config.STRIPE_SECRET_KEY.startsWith('sk_test_'))
 const stripe=new Stripe(config.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
 const db=createClient(local.API_URL,local.SERVICE_ROLE_KEY)
 const {data:before,error}=await db.from('subscriptions').select('*').eq('user_id',account.id).single();assert.ifError(error)
 assert(!before.stripe_customer_id,'Requires unlinked synthetic account')
 const jar=new Map<string,string>()
 const auth=createServerClient(local.API_URL,local.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>jar.set(c.name,c.value))}})
 assert.ifError((await auth.auth.signInWithPassword({email:account.email,password:account.password})).error)
 const headers={cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}
 const call=async(path:string,body?:unknown)=>{const response=await fetch(`http://127.0.0.1:3102/api/${path}`,{method:'POST',headers:{...headers,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(response.status,200,`${path}: ${await response.clone().text()}`);return response.json()}
 const plan=async()=>{const r=await fetch('http://127.0.0.1:3102/api/subscription',{headers});assert.equal(r.status,200);return r.json()}
 const memberJar=new Map<string,string>()
 const memberAuth=createServerClient(local.API_URL,local.ANON_KEY,{cookies:{getAll:()=>[...memberJar].map(([name,value])=>({name,value})),setAll:items=>items.forEach(c=>memberJar.set(c.name,c.value))}})
 if(business) assert.ifError((await memberAuth.auth.signInWithPassword({email:accounts.member.email,password:accounts.member.password})).error)
 const memberPlan=async()=>{
  const response=await fetch('http://127.0.0.1:3102/api/subscription',{headers:{cookie:[...memberJar].map(([k,v])=>`${k}=${v}`).join('; ')}})
  assert.equal(response.status,200)
  const result=await response.json()
  assert(!result.subscription?.stripe_customer_id,'Member must not receive owner billing identifiers')
  return result.plan
 }
 const clock=(process.argv.includes('--replacement')||process.argv.includes('--payment-failure')||process.argv.includes('--schedule-transition'))?await stripe.testHelpers.testClocks.create({frozen_time:Math.floor(Date.now()/1000),name:'Amida isolated renewal TEST'}):undefined
 const customer=await stripe.customers.create({...(clock?{test_clock:clock.id}:{}),name:'Amida isolated lifecycle TEST',metadata:{purpose:'release-local-lifecycle'}});assert(!customer.livemode)
 let sub:Stripe.Subscription|undefined
 try{
  const crossProvider = process.argv.includes('--cross-provider')
  const appleURL = 'http://127.0.0.1:3102/api/iap/purchase-check'
  const checkApple = async () => {
    const appleHeaders = {...headers,'X-Purchase-Attempt':crypto.randomUUID()}
    const response = await fetch(appleURL,{method:'POST',headers:appleHeaders})
    if (response.ok) assert((await fetch(appleURL,{method:'DELETE',headers:appleHeaders})).ok)
    return response
  }
  if (process.argv.includes('--stripe-interruption')) {
    assert(!business)
    assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id}).eq('user_id', account.id)).error)
    const body = {plan:'pro',priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID}
    for (const point of ['before-create','after-create']) {
      const args = {p_user_id:account.id,p_attempt_id:crypto.randomUUID(),p_provider:'stripe'}
      const claim = await db.rpc('claim_subscription_purchase',{...args,p_prepare:true})
      assert.ifError(claim.error); assert.equal(claim.data,true)
      try {
        let initial: Stripe.Checkout.Session | undefined
        if (point === 'after-create') {
          initial = await stripe.checkout.sessions.create({customer:customer.id,mode:'subscription',
            line_items:[{price:body.priceId,quantity:1}],metadata:{trial_days:'0',user_id:account.id},
            success_url:'http://127.0.0.1:3102/settings?upgrade=success',
            cancel_url:'http://127.0.0.1:3102/settings?upgrade=canceled'})
          assert(!initial.livemode)
        }
        // Model the database and provider state left by a terminated worker.
        // Advance only this synthetic reservation for the first case.
        if (point === 'before-create') {
          const aged = await db.from('subscription_purchase_attempts')
            .update({prepare_until:new Date(Date.now()-1000).toISOString()})
            .eq('user_id',account.id).eq('attempt_id',args.p_attempt_id).select('attempt_id').single()
          assert.ifError(aged.error)
        } else {
          console.log('Stripe TEST checkout created. Waiting for the abandoned worker reservation to expire.')
          await new Promise(resolve=>setTimeout(resolve,91000))
        }
        const old = await db.rpc('refresh_stripe_checkout_preparation',{p_user_id:account.id,p_attempt_id:args.p_attempt_id})
        assert.ifError(old.error); assert.equal(old.data,false)
        const result = await call('stripe/create-checkout',body)
        const open = await stripe.checkout.sessions.list({customer:customer.id,status:'open'})
        assert.equal(open.data.length,1); assert.equal(result.url,open.data[0].url)
        if (initial) { assert.equal(open.data[0].id,initial.id);assert.equal(result.url,initial.url) }
        assert.equal((await checkApple()).status,409)
        await stripe.checkout.sessions.expire(open.data[0].id)
        console.log('PASS:',point,'retry returned the sole correct Stripe TEST checkout and kept Apple closed')
      } finally {
        assert.ifError((await db.rpc('release_subscription_purchase',args)).error)
      }
    }
    return
  }
  if (process.argv.includes('--apple-preparation')) {
    assert(!business)
    const attempt = crypto.randomUUID()
    const phase = (value:string) => fetch(appleURL,{method:'POST',headers:{
      ...headers,'X-Purchase-Attempt':attempt,'X-Purchase-Phase':value,
    }})
    try {
      assert.equal((await phase('prepare')).status,200)
      console.log('Prepared Apple checkout; simulating a closed app before StoreKit opens')
      await new Promise(resolve=>setTimeout(resolve,91000))
      assert.equal((await phase('activate')).status,409)
      assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id}).eq('user_id', account.id)).error)
      await call('stripe/create-checkout',{plan:'pro',priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID})
      const open=await stripe.checkout.sessions.list({customer:customer.id,status:'open'})
      assert.equal(open.data.length,1)
      assert(!open.data[0].livemode)
      await stripe.checkout.sessions.expire(open.data[0].id)
      console.log('PASS: abandoned Apple preflight expired in real time; late activation refused and Stripe TEST checkout opened')
    } finally {
      assert((await fetch(appleURL,{method:'DELETE',headers:{...headers,'X-Purchase-Attempt':attempt}})).ok)
    }
    return
  }
  if (process.argv.includes('--simultaneous-start')) {
    assert(!business)
    assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id}).eq('user_id', account.id)).error)
    const appleHeaders = {...headers,'X-Purchase-Attempt':crypto.randomUUID()}
    try {
      const [apple,web] = await Promise.all([
        fetch(appleURL,{method:'POST',headers:appleHeaders}),
        fetch('http://127.0.0.1:3102/api/stripe/create-checkout',{
          method:'POST',headers:{...headers,'Content-Type':'application/json'},
          body:JSON.stringify({plan:'pro',priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID}),
        }),
      ])
      assert.deepEqual([apple.status,web.status].sort(),[200,409])
      const open = await stripe.checkout.sessions.list({customer:customer.id,status:'open'})
      assert.equal(open.data.length,web.ok ? 1 : 0)
      for (const checkout of open.data) await stripe.checkout.sessions.expire(checkout.id)
      console.log('PASS: competing HTTP starts admitted exactly one checkout; Stripe TEST open sessions agree')
    } finally {
      assert((await fetch(appleURL,{method:'DELETE',headers:appleHeaders})).ok)
    }
    assert.equal((await checkApple()).status,200)
    console.log('PASS: verified checkout closure permits a subsequent Apple attempt')
    return
  }
  if (crossProvider) {
    assert(!business)
    assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id}).eq('user_id', account.id)).error)
    assert.equal((await checkApple()).status,200)
    await call('stripe/create-checkout', {plan:'pro', priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID})
    const [open] = (await stripe.checkout.sessions.list({customer:customer.id, status:'open'})).data
    assert(!open.livemode)
    assert.equal((await checkApple()).status,409)
    await stripe.checkout.sessions.expire(open.id)
    assert.equal((await checkApple()).status,200)
    console.log('PASS: open Stripe TEST checkout blocks Apple; expired checkout permits a new purchase')
  }
  if (process.argv.includes('--paid-checkout')) {
    assert(!business)
    assert.equal((await plan()).plan, 'free')
    assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id}).eq('user_id', account.id)).error)
    const result = await call('stripe/create-checkout', {plan:'pro', priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID})
    const [session] = (await stripe.checkout.sessions.list({customer:customer.id, status:'open'})).data
    assert.equal(session.livemode, false)
    assert.equal(new URL(result.url).hostname, 'checkout.stripe.com')
    assert.equal(session.url, result.url)
    assert.equal(session.success_url, 'http://127.0.0.1:3102/settings?upgrade=success')
    const price = await stripe.prices.retrieve(config.STRIPE_PRO_MONTHLY_PRICE_ID)
    assert.equal(session.amount_total, price.unit_amount)
    assert(session.amount_total && session.amount_total > 0)
    const browser = await chromium.launch()
    let listener: Awaited<ReturnType<typeof startCheckoutListener>> | undefined
    try {
      const context = await browser.newContext({locale:'en-US',viewport:{width:1280,height:850}})
      await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
      const page = await context.newPage()
      await page.goto(result.url, {waitUntil:'domcontentloaded'})
      async function checkoutField(placeholder: string) {
        let field: Locator | undefined
        await expect.poll(async () => {
          for (const frame of page.frames()) {
            const candidate = frame.getByPlaceholder(placeholder, {exact:true}).first()
            if (await candidate.isVisible()) {
              field = candidate
              return true
            }
          }
          return false
        }, {timeout:30000}).toBe(true)
        assert(field)
        return field
      }
      await (await checkoutField('you@example.com')).fill('amida-checkout@example.invalid')
      await (await checkoutField('Card number')).fill('4242424242424242')
      await (await checkoutField('MM / YY')).fill('1235')
      await (await checkoutField('Security code')).fill('123')
      await (await checkoutField('First and last name')).fill('Amida Test')
      const submit = page.frames().map(frame=>frame.getByRole('button',{name:'Pay and subscribe',exact:true}))
      let button
      for (const candidate of submit) { if (await candidate.isVisible()) button=candidate }
      assert(button,'Hosted checkout submit must be visible')
      if (process.argv.includes('--no-return')) {
        listener = await startCheckoutListener(session.id, config, local)
        await context.route('http://127.0.0.1:3102/**',route=>route.abort())
        assert.equal((await plan()).plan,'free')
        await button.click()
        await expect.poll(async ()=>(await stripe.checkout.sessions.retrieve(session.id)).payment_status,{timeout:60000}).toBe('paid')
        await context.close()
        await expect.poll(()=>listener?.delivered(),{timeout:60000}).toBe(true)
      } else {
        const synced = page.waitForResponse(r=>r.url()==='http://127.0.0.1:3102/api/stripe/sync' && r.request().method()==='POST',{timeout:90000})
        const [sync] = await Promise.all([synced, button.click()])
        assert.equal(sync.status(),200)
        assert.equal((await sync.json()).synced,true)
        assert.equal(new URL(page.url()).pathname,'/settings')
      }
      const completed = await stripe.checkout.sessions.retrieve(session.id)
      assert.equal(completed.status,'complete')
      assert.equal(completed.payment_status,'paid')
      assert.equal(typeof completed.subscription,'string')
      sub = await stripe.subscriptions.retrieve(completed.subscription as string)
      assert.equal(sub.status,'active')
      const invoice = await stripe.invoices.retrieve(sub.latest_invoice as string)
      assert.equal(invoice.amount_paid,price.unit_amount)
      assert.equal((await plan()).plan,'pro')
      console.log(listener ? 'PASS: Stripe TEST delivered checkout.session.completed to the built webhook; paid Pro active without browser return or sync' : 'PASS: paid hosted Checkout, exact monthly price, browser return to Settings, automatic sync and Pro access')
    } finally {listener?.close(); await browser.close()}
    return
  }
  if (process.argv.includes('--trial-checkout')) {
    assert(!business)
    assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id, status:'active', plan:'free'}).eq('user_id', account.id)).error)
    const request = {plan:'pro', priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID}
    const paid = await call('stripe/create-checkout', request)
    const trial = await call('stripe/create-checkout', {...request, trial:true})
    assert.notEqual(paid.url, trial.url)
    const retried = await call('stripe/create-checkout', {...request, trial:true})
    assert.equal(retried.url, trial.url)
    const sessions = await stripe.checkout.sessions.list({customer:customer.id,status:'open'})
    assert.equal(sessions.data.length, 1)
    const session = sessions.data[0]
    assert.equal(session.livemode, false)
    assert.equal(session.amount_total, 0)
    assert.equal(session.metadata?.trial_days,'14')
    assert.equal(new URL(trial.url).hostname,'checkout.stripe.com')
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({locale:'en-US', viewport:{width:1280,height:850}})
      await page.goto(trial.url, {waitUntil:'domcontentloaded'})
      await expect(page.getByText(/14.day|14 days/i).first()).toBeVisible({timeout:45000})
      console.log('PASS: Stripe TEST checkout shows 14-day trial, zero due today, and retry preserves the same session')
      await page.screenshot({path:'../amida/review/stripe-trial-checkout-20261205.png'})
    } finally {await browser.close()}
    return
  }
  const pm=await stripe.paymentMethods.attach('pm_card_visa',{customer:customer.id})
  sub=await stripe.subscriptions.create({customer:customer.id,items:[{price:config.STRIPE_PRO_MONTHLY_PRICE_ID}],default_payment_method:pm.id,payment_behavior:'error_if_incomplete'})
  assert.equal(sub.status,'active');assert(!sub.livemode)
  const invoice=await stripe.invoices.retrieve(sub.latest_invoice as string);assert.equal(invoice.status,'paid')
  assert.ifError((await db.from('subscriptions').update({stripe_customer_id:customer.id}).eq('user_id',account.id)).error)
  if (crossProvider) {
    assert.equal((await checkApple()).status,409)
    console.log('PASS: live Stripe TEST subscription blocks Apple before local entitlement sync')
  }
  assert.equal((await call('stripe/sync')).synced,true)
  const active=await plan();assert.equal(active.plan,'pro')
  if (crossProvider) {
    assert.equal((await checkApple()).status,409)
    await stripe.subscriptions.cancel(sub.id)
    assert.ifError((await db.from('subscriptions').update({
      plan:'pro',status:'active',payment_provider:'apple',stripe_subscription_id:null,
      current_period_end:new Date(Date.now()+86400000).toISOString(),
    }).eq('user_id',account.id)).error)
    const checkout = await fetch('http://127.0.0.1:3102/api/stripe/create-checkout', {
      method:'POST',headers:{...headers,'Content-Type':'application/json'},
      body:JSON.stringify({plan:'pro',priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID}),
    })
    assert.equal(checkout.status,409)
    assert.match((await checkout.json()).error,/App Store/)
    assert.equal((await stripe.checkout.sessions.list({customer:customer.id,status:'open'})).data.length,0)
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext({locale:'en-US', reducedMotion:'reduce'})
      await context.addCookies([...jar].map(([name,value]) => ({name,value,url:'http://127.0.0.1:3102'})))
      const page = await context.newPage()
      for (const width of [390,1440]) {
        await page.setViewportSize({width,height:900})
        await page.goto('http://127.0.0.1:3102/settings?tab=subscription', { waitUntil:'domcontentloaded' })
        await expect(page.getByText('Change plans in the App Store', {exact:false})).toBeVisible({timeout:120000})
        await expect(page.getByRole('button',{name:'Manage in App Store',exact:true})).toHaveCount(1)
        await expect(page.getByRole('button',{name:'Upgrade to Business',exact:true})).toHaveCount(0)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      }
      console.log('PASS: Apple subscriber sees one billing destination on mobile and desktop web')
    } finally { await browser.close() }
    console.log('PASS: synced Stripe blocks Apple; local Apple subscription blocks new Stripe checkout')
    return
  }
  if (process.argv.includes('--replacement')) {
    assert(clock)
    const previous = await stripe.subscriptions.cancel(sub.id)
    sub = await stripe.subscriptions.create({customer:customer.id,items:[{price:config.STRIPE_PRO_MONTHLY_PRICE_ID}],
      default_payment_method:pm.id,payment_behavior:'error_if_incomplete'})
    assert.equal(sub.status,'active')
    assert.equal(previous.created,sub.created,'Test clock must produce identical creation timestamps')
    const eventTime = Math.floor(Date.now()/1000)
    async function deliver(id: string) {
      const payload = JSON.stringify({id:`evt_release_${id}`,object:'event',type:'checkout.session.completed',
        created:eventTime,data:{object:{subscription:id,customer:customer.id,metadata:{user_id:account.id}}}})
      const signature = stripe.webhooks.generateTestHeaderString({payload,secret:config.STRIPE_WEBHOOK_SECRET})
      const res = await fetch('http://127.0.0.1:3102/api/stripe/webhook',{method:'POST',
        headers:{'stripe-signature':signature},body:payload})
      assert.equal(res.status,200,await res.text())
    }
    await deliver(sub.id)
    await deliver(sub.id)
    assert.equal((await plan()).subscription.stripe_subscription_id,sub.id)
    await deliver(previous.id)
    assert.equal((await plan()).subscription.stripe_subscription_id,sub.id)
    assert.equal((await plan()).plan,'pro')
    assert.ifError((await db.from('subscriptions').update({stripe_subscription_id:previous.id}).eq('user_id',account.id)).error)
    assert.equal((await call('stripe/sync')).synced,true)
    assert.equal((await plan()).subscription.stripe_subscription_id,sub.id)
    console.log('PASS: identical Stripe TEST creation timestamps; duplicate replacement event accepted, delayed old checkout ignored, sync recovered current Pro')
    return
  }
  if(process.argv.includes('--payment-failure')){
   const declined=await stripe.paymentMethods.attach('pm_card_chargeCustomerFail',{customer:customer.id})
   assert(clock)
   await stripe.subscriptions.update(sub.id,{default_payment_method:declined.id})
   const advance=async(time:number)=>{
    await stripe.testHelpers.testClocks.advance(clock.id,{frozen_time:time})
    for(let i=0;i<60;i++){
     const state=await stripe.testHelpers.testClocks.retrieve(clock.id)
     if(state.status==='ready') return
     await new Promise(resolve=>setTimeout(resolve,1000))
    }
    throw new Error('Stripe TEST clock did not become ready')
   }
   await advance(sub.items.data[0].current_period_end+1)
   await advance(sub.items.data[0].current_period_end+7200)
   let current=await stripe.subscriptions.retrieve(sub.id)
   assert.equal(current.status,'past_due','Test must trigger actual failed Stripe payment')
   const failedInvoice=await stripe.invoices.retrieve(current.latest_invoice as string)
   assert.equal(failedInvoice.status,'open');assert(failedInvoice.amount_remaining>0)
   const deliver=async(snapshot:Stripe.Subscription)=>{
    const payload=JSON.stringify({id:`evt_local_${snapshot.status}`,object:'event',type:'customer.subscription.updated',created:Math.floor(Date.now()/1000),data:{object:snapshot}})
    const signature=stripe.webhooks.generateTestHeaderString({payload,secret:config.STRIPE_WEBHOOK_SECRET})
    const response=await fetch('http://127.0.0.1:3102/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload})
    assert.equal(response.status,200,await response.text())
   }
   assert.equal((await call('stripe/sync')).synced,true)
   assert.equal((await plan()).plan,'free','Sync catches failed renewal before webhook')
   await deliver(current)
   assert.equal((await plan()).plan,'free','Failed renewal removes paid access')
   await stripe.subscriptions.update(sub.id,{default_payment_method:pm.id})
   assert.equal((await stripe.invoices.pay(failedInvoice.id,{payment_method:pm.id})).status,'paid')
   current=await stripe.subscriptions.retrieve(sub.id);assert.equal(current.status,'active')
   await deliver(current)
   assert.equal((await plan()).plan,'pro','Paid invoice restores access')
   // A delayed failed snapshot must not undo the current recovered state.
   await deliver({...current,status:'past_due'})
   assert.equal((await plan()).plan,'pro')
   console.log('PASS: actual Stripe TEST renewal declined; signed update removes Pro; payment recovers Pro; delayed failure snapshot cannot revoke recovered access')
   return
  }
  if(business){
   assert.equal(await memberPlan(),'free','Owner Pro does not grant Business to member')
   if(process.argv.includes('--annual-ui')){
    const browser=await chromium.launch({headless:true});try{
     const context=await browser.newContext({reducedMotion:'reduce'});await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const}))); const page=await context.newPage()
     for(const width of [390,1440]){
      await page.setViewportSize({width,height:900});await page.goto('http://127.0.0.1:3102/settings?tab=subscription',{waitUntil:'domcontentloaded',timeout:60000})
      const buttons=page.getByRole('button',{name:'Upgrade to Business',exact:true});await expect(buttons).toHaveCount(2,{timeout:60000});await expect(buttons.last()).toBeEnabled({timeout:60000});const yearly=await stripe.prices.retrieve(config.STRIPE_TEAM_YEARLY_PRICE_ID);assert(yearly.unit_amount!==null);await expect(page.getByText(formatBillingPrice({amount:yearly.unit_amount,currency:yearly.currency},'en-US'),{exact:true}).first()).toBeVisible()
      const quoteResponse=page.waitForResponse(r=>r.url().endsWith('/api/stripe/change-plan')&&r.request().method()==='POST');await buttons.last().click();const res=await quoteResponse;assert.equal(res.status(),200);const {quote}=await res.json();assert(quote.amount>0)
      const dialog=page.getByRole('alertdialog');await expect(dialog).toBeVisible();await expect(dialog).toContainText('Business — Yearly');await expect(dialog).toContainText('Estimated payment today:');await expect(dialog).toContainText('Business activates after payment succeeds');assert.equal((await plan()).plan,'pro');assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth+1),false)
      await page.screenshot({path:`../amida/review/stripe-upgrade-annual-${width}-20261205.png`,animations:'disabled'})
      if(width===390){await dialog.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal((await plan()).plan,'pro');continue}
      const confirmation=page.waitForResponse(r=>r.url().endsWith('/api/stripe/change-plan')&&r.request().method()==='POST');await dialog.getByRole('button',{name:'Confirm payment',exact:true}).click();const paid=await confirmation;assert.equal(paid.status(),200);assert.equal((await paid.json()).success,true)
      const current:Stripe.Subscription=await stripe.subscriptions.retrieve(sub.id);assert.equal(current.items.data[0].price.id,config.STRIPE_TEAM_YEARLY_PRICE_ID);const invoice=await stripe.invoices.retrieve(current.latest_invoice as string);assert.equal(invoice.status,'paid');assert.equal(invoice.amount_due,quote.amount);assert.equal((await plan()).plan,'team');assert.equal(await memberPlan(),'team')
      console.log('PASS: annual upgrade confirmation mobile+desktop; cancel preserves Pro; confirmed annual invoice equals quote; Business activated')
     }
    }finally{await browser.close()}
    return
   }

   if(process.argv.includes('--upgrade-failure')||(process.argv.includes('--upgrade-auth')||process.argv.includes('--upgrade-auth-hosted'))){
    const declined=await stripe.paymentMethods.attach((process.argv.includes('--upgrade-auth')||process.argv.includes('--upgrade-auth-hosted'))?'pm_card_authenticationRequired':'pm_card_chargeCustomerFail',{customer:customer.id})
    await stripe.subscriptions.update(sub.id,{default_payment_method:declined.id})
   }
   const {quote}=await call('stripe/change-plan',{plan:'team',interval:'monthly',preview:true})
   assert.ok(quote.amount>=0);assert.equal((await plan()).plan,'pro')
   const upgrade=await call('stripe/change-plan',{plan:'team',interval:'monthly',quote})
   if(process.argv.includes('--upgrade-failure')||(process.argv.includes('--upgrade-auth')||process.argv.includes('--upgrade-auth-hosted'))){
    assert.equal(upgrade.paymentPending,true);assert( upgrade.paymentUrl?.startsWith('https://'))
    let pending=await stripe.subscriptions.retrieve(sub.id);assert(pending.pending_update);assert.equal(pending.items.data[0].price.id,config.STRIPE_PRO_MONTHLY_PRICE_ID)
    assert.equal((await plan()).plan,'pro');assert.equal(await memberPlan(),'free')
    const open=await stripe.invoices.retrieve(pending.latest_invoice as string);assert.equal(open.status,'open');assert.equal(open.amount_due,quote.amount)
    if((process.argv.includes('--upgrade-auth')||process.argv.includes('--upgrade-auth-hosted'))){ const payments=await stripe.invoicePayments.list({invoice:open.id,expand:['data.payment.payment_intent']}); const intent=payments.data[0]?.payment.payment_intent; assert(intent&&typeof intent!=='string'); assert(['requires_action','requires_payment_method'].includes(intent.status)); console.log('PASS: authentication-required test card leaves Business pending; invoice intent status',intent.status) }
    const retry=await call('stripe/change-plan',{plan:'team',interval:'monthly',preview:true});assert.equal(retry.paymentPending,true)
    assert.equal((await stripe.subscriptions.retrieve(sub.id)).latest_invoice,open.id)
    if(process.argv.includes('--upgrade-auth-hosted')){
     assert.equal(open.livemode,false);assert(open.hosted_invoice_url);assert.equal(new URL(open.hosted_invoice_url).hostname,'invoice.stripe.com')
     const browser=await chromium.launch({headless:true});try{
      const page=await browser.newPage({...devices['iPhone 13']});await page.goto(open.hosted_invoice_url,{waitUntil:'domcontentloaded',timeout:60000});await page.waitForTimeout(4000)
      await page.screenshot({path:'../amida/review/stripe-hosted-auth-initial-20261205.png',animations:'disabled'})
      const confirm=page.getByRole('button',{name:/Confirm payment/i});await expect(confirm).toBeEnabled({timeout:60000});await confirm.click();
      let challenge=false
      for(let tries=0;tries<40;tries++){
       for(const frame of page.frames()){
        const complete=frame.getByRole('button',{name:/^(complete|complete authentication|complete test authentication|authorize test payment)$/i});
        if(await frame.getByRole('button',{name:'Fail',exact:true}).count()===1&&await complete.count()===1&&await complete.isVisible()){assert.equal((await plan()).plan,'pro');if(process.argv.includes('--touch-confirm')){await complete.tap()}else{await complete.focus();await complete.press('Enter')};challenge=true;break}
       }
       if(challenge)break;await page.waitForTimeout(1000)
      }
      if(!challenge){await page.screenshot({path:'../amida/review/stripe-hosted-auth-challenge-20261205.png'});console.log('Challenge button labels:',await Promise.all(page.frames().map(f=>f.getByRole('button').allTextContents())));throw new Error('Hosted test challenge control not found')}
      for(let tries=0;tries<30;tries++){if((await stripe.invoices.retrieve(open.id)).status==='paid')break;await page.waitForTimeout(1000)}
      const finalInvoice=await stripe.invoices.retrieve(open.id);if(finalInvoice.status!=='paid'){await page.screenshot({path:'../amida/review/stripe-hosted-auth-result-20261205.png'});const payments=await stripe.invoicePayments.list({invoice:open.id,expand:['data.payment.payment_intent']});console.log('Post challenge payment states',payments.data.map(p=>typeof p.payment.payment_intent==='object'?p.payment.payment_intent?.status:'unexpanded'));console.log('Visible controls',await page.getByRole('button').allTextContents())};assert.equal(finalInvoice.status,'paid');await call('stripe/sync');assert.equal((await plan()).plan,'team');assert.equal(await memberPlan(),'team');console.log('PASS: actual hosted Stripe TEST challenge completed, payment paid, then Business activated')
     }finally{await browser.close()}
     return
    }
    await stripe.invoices.pay(open.id,{payment_method:pm.id})
    pending=await stripe.subscriptions.retrieve(sub.id);assert.equal(pending.pending_update,null);assert.equal(pending.items.data[0].price.id,config.STRIPE_TEAM_MONTHLY_PRICE_ID)
    await call('stripe/sync');console.log('PASS: failed Business payment retains Pro; retry reuses invoice; successful payment and sync activate Business')
   }
   const upgraded=await stripe.subscriptions.retrieve(sub.id); const upgradeInvoice=await stripe.invoices.retrieve(upgraded.latest_invoice as string);assert.equal(upgradeInvoice.status,'paid');assert.equal(upgradeInvoice.amount_due,quote.amount)
   assert.equal((await plan()).plan,'team')
   assert.equal(await memberPlan(),'team','Member inherits paid Business')
   assert.equal((await stripe.subscriptions.retrieve(sub.id)).items.data[0].price.id,config.STRIPE_TEAM_MONTHLY_PRICE_ID)
   const blocked=await fetch('http://127.0.0.1:3102/api/stripe/change-plan',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({plan:'pro',interval:'monthly'})})
   assert.equal(blocked.status,409,'Active member blocks downgrade')
   assert.equal((await blocked.json()).error,'remove_members_first')
   assert.match(accounts.member.id,/^[0-9a-f-]{36}$/)
   const removed=(value:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1','-c',`UPDATE public.company_members SET removed_at=${value} WHERE user_id='${accounts.member.id}'`],{stdio:'pipe'})
   try{
    removed('now()')
    assert.equal(await memberPlan(),'free','Removed member loses inherited plan')
    let interruptedSchedule
    if (process.argv.includes('--interrupted-create')) {
      // Model the state after Stripe accepts the app's create call and the server
      // stops before receiving the schedule ID. A new request must recover from Stripe alone.
      interruptedSchedule = await stripe.subscriptionSchedules.create({from_subscription:sub.id}, {
        idempotencyKey:`amida-downgrade/${sub.id}/${config.STRIPE_PRO_MONTHLY_PRICE_ID}/${crypto.randomUUID()}`,
      })
    }
    assert.equal((await call('stripe/change-plan',{plan:'pro',interval:'monthly'})).scheduled,true)
    const scheduled=await stripe.subscriptions.retrieve(sub.id);assert(scheduled.schedule)
    if (interruptedSchedule) { assert.equal(scheduled.schedule,interruptedSchedule.id); console.log('PASS: interrupted creation recovered the original Stripe schedule from its creation event') }
    assert.equal(scheduled.items.data[0].price.id,config.STRIPE_TEAM_MONTHLY_PRICE_ID,'Business retained until period end')
    if(process.argv.includes('--retry-downgrade')) {
     const scheduleId=typeof scheduled.schedule==='string'?scheduled.schedule:scheduled.schedule!.id
     // Simulate the app write being lost after Stripe completed the schedule.
     assert.ifError((await db.from('subscriptions').update({pending_plan:null}).eq('user_id',account.id)).error)
     assert.equal((await call('stripe/change-plan',{plan:'pro',interval:'monthly'})).scheduled,true)
     const retried=await stripe.subscriptions.retrieve(sub.id)
     assert.equal(typeof retried.schedule==='string'?retried.schedule:retried.schedule?.id,scheduleId)
     assert.equal((await plan()).subscription.pending_plan,'pro')
     const schedule = await stripe.subscriptionSchedules.retrieve(scheduleId)
     const effectiveAt = schedule.phases[1].start_date * 1000
     assert.equal(Date.parse((await plan()).subscription.current_period_end), effectiveAt)
     const browser = await chromium.launch()
     try {
       const page = await browser.newPage({locale:'en-US',timezoneId:'Europe/Stockholm'})
       await page.context().addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
       const date = new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'Europe/Stockholm'}).format(effectiveAt)
       for (const width of [390,1440]) {
         await page.setViewportSize({width,height:900})
         await page.goto('http://127.0.0.1:3102/settings?tab=subscription')
         const notice = page.getByText(`Business changes to Pro on ${date}.`,{exact:true})
         await expect(notice).toBeVisible({timeout:90000}).catch(async error=>{
           await page.screenshot({path:'.release-test/downgrade-date-diagnostic.png'})
           console.log('Settings headings',await page.getByRole('heading').allTextContents())
           throw error
         })
         await expect(page.getByRole('button',{name:'Keep Business',exact:true})).toBeVisible()
         await expect(page.getByText(/^Renews:/)).toHaveCount(0)
         await notice.scrollIntoViewIfNeeded()
         await page.screenshot({path:`../amida/review/stripe-downgrade-date-${width}-20261205.png`,animations:'disabled'})
       }
     } finally {await browser.close()}
     console.log('PASS: downgrade notice on mobile and desktop matches the actual Stripe phase start')
     console.log('PASS: Stripe TEST retry preserves schedule identity and restores missing pending plan')
    }
    if(process.argv.includes('--schedule-transition')){
     assert(clock)
     await stripe.testHelpers.testClocks.advance(clock.id,{frozen_time:scheduled.items.data[0].current_period_end+1})
     let ready=false
     for(let i=0;i<60;i++){
      if((await stripe.testHelpers.testClocks.retrieve(clock.id)).status==='ready'){ready=true;break}
      await new Promise(resolve=>setTimeout(resolve,1000))
     }
     assert(ready,'Test clock must finish advancing')
     const transitioned=await stripe.subscriptions.retrieve(sub.id)
     assert.equal(transitioned.items.data[0].price.id,config.STRIPE_PRO_MONTHLY_PRICE_ID)
     const payload=JSON.stringify({id:'evt_local_schedule_transition',object:'event',type:'customer.subscription.updated',created:Math.floor(Date.now()/1000),data:{object:transitioned}})
     const signature=stripe.webhooks.generateTestHeaderString({payload,secret:config.STRIPE_WEBHOOK_SECRET})
     const response=await fetch('http://127.0.0.1:3102/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload})
     assert.equal(response.status,200,await response.text())
     const state=await plan();assert.equal(state.plan,'pro');assert.equal(state.subscription.pending_plan,null)
     assert.equal(await memberPlan(),'free')
     console.log('PASS: actual Stripe TEST period boundary changes Business to Pro; signed update changes app plan and clears pending downgrade')
     return
    }
    await call('stripe/cancel-downgrade')
    assert.equal((await stripe.subscriptions.retrieve(sub.id)).schedule,null)
   }finally{
    removed('NULL')
   }
   assert.equal(await memberPlan(),'team','Restored member regains Business')
   console.log('PASS: Business upgrade; active member blocks downgrade; removed member permits schedule; cancel downgrade releases schedule')
  }
  await call('stripe/cancel');assert.equal((await stripe.subscriptions.retrieve(sub.id)).cancel_at_period_end,true)
  await call('stripe/reactivate');assert.equal((await stripe.subscriptions.retrieve(sub.id)).cancel_at_period_end,false)
  const deleted=await stripe.subscriptions.cancel(sub.id)
  const payload=JSON.stringify({id:'evt_local_release_lifecycle',object:'event',type:'customer.subscription.deleted',created:Math.floor(Date.now()/1000),data:{object:deleted}})
  const signature=stripe.webhooks.generateTestHeaderString({payload,secret:config.STRIPE_WEBHOOK_SECRET})
  const result=await fetch('http://127.0.0.1:3102/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload});assert.equal(result.status,200,await result.text())
  assert.equal((await plan()).plan,'free')
  if(business) assert.equal(await memberPlan(),'free','Ended Business removes inherited plan')
  console.log('PASS: Stripe TEST invoice paid; app sync grants Pro; cancellation/reactivation verified in Stripe; locally signed cancellation removes Pro')
 }finally{
  if(sub){const current=await stripe.subscriptions.retrieve(sub.id);if(current.status!=='canceled')await stripe.subscriptions.cancel(sub.id)}
  await stripe.customers.del(customer.id)
  if(clock) await stripe.testHelpers.testClocks.del(clock.id)
  assert.ifError((await db.from('subscriptions').update(before).eq('user_id',account.id)).error)
  await auth.auth.signOut()
  if(business) await memberAuth.auth.signOut()
  console.log('Restored local subscription and removed isolated Stripe TEST customer')
 }
}
main().then(()=>process.exit(0),e=>{console.error(e instanceof Error?e.message:'Lifecycle failed');if(e instanceof Error) console.error(e.stack?.split('\n').filter(line=>line.includes('release-stripe-lifecycle.ts:')).slice(0,2).join('\n'));process.exit(1)})
