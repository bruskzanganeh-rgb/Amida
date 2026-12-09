import {startCheckoutListener} from './release-stripe-event-listener'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import Stripe from 'stripe'
import {chromium,expect,type Locator} from '@playwright/test'
import {createServerClient} from '@supabase/ssr'
import {recordPaidMaxInvoice} from '../lib/stripe-max-invoice'
import {finishOwnerPayment} from '../lib/business-owner-cutover'

const appUrl = process.argv.includes('--isolated-port') ? 'http://127.0.0.1:31528' : 'http://127.0.0.1:3102'

async function run(){
 const config=JSON.parse(fs.readFileSync('.release-test/.env.local.stripe.json','utf8'))
 const local=JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json','utf8'))
 assert(config.STRIPE_SECRET_KEY.startsWith('sk_test_'));assert.equal(local.API_URL,'http://127.0.0.1:58321')
 const db=createClient(local.API_URL,local.SERVICE_ROLE_KEY,{auth:{persistSession:false}})
 const stripe=new Stripe(config.STRIPE_SECRET_KEY,{apiVersion:'2026-01-28.clover'})
 const afterRenewal=process.argv.includes('--after-paid-renewal')
 const testMax=process.argv.includes('--max')
 const price=testMax ? config.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID : config.STRIPE_TEAM_MONTHLY_PRICE_ID
 assert(price)
 if (testMax) process.env.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID=price
 const clock=await stripe.testHelpers.testClocks.create({frozen_time:Math.floor(Date.now()/1000),name:'Amida integrated ownership'})
 const cid=randomUUID(), owner=randomUUID(),member=randomUUID(),client=randomUUID()
 const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
 try {
  const payer=await stripe.customers.create({test_clock:clock.id,metadata:{user_id:owner}})
  const successor=await stripe.customers.create({test_clock:clock.id,metadata:{user_id:member}})
  const card=await stripe.paymentMethods.attach('pm_card_visa',{customer:payer.id})
  const original=await stripe.subscriptions.create({customer:payer.id,default_payment_method:card.id,items:[{price}]})
  const renewal=original.items.data[0].current_period_end
  const email=owner+'@example.invalid',password=randomUUID()+'Aa!'
  const account=await db.auth.admin.createUser({id:owner,email,password,email_confirm:true})
  assert.ifError(account.error);assert.equal(account.data.user?.id,owner)
  const jar=new Map<string,string>()
  const auth=createServerClient(local.API_URL,local.ANON_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(c=>jar.set(c.name,c.value))}})
  assert.ifError((await auth.auth.signInWithPassword({email,password})).error)
  const headers={cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),'X-Amida-Account':owner}
  const gig=randomUUID(), invoice=randomUUID(), receipt=randomUUID(), type=randomUUID()
  const memberEmail=member+'@example.invalid',memberPassword=randomUUID()+'Aa!'
  assert.ifError((await db.auth.admin.createUser({id:member,email:memberEmail,password:memberPassword,email_confirm:true})).error)
  const memberJar=new Map<string,string>()
  const memberAuth=createServerClient(local.API_URL,local.ANON_KEY,{cookies:{getAll:()=>[...memberJar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(c=>memberJar.set(c.name,c.value))}})
  assert.ifError((await memberAuth.auth.signInWithPassword({email:memberEmail,password:memberPassword})).error)
  sql(`BEGIN;
   INSERT INTO companies(id,company_name,gig_visibility) VALUES('${cid}','Cutover test','shared');
   INSERT INTO company_members(company_id,user_id,role) VALUES('${cid}','${owner}','owner'),('${cid}','${member}','member');
   INSERT INTO subscriptions(company_id,user_id,plan,status,stripe_customer_id,stripe_subscription_id,stripe_price_id,current_period_end)
   VALUES('${cid}','${owner}','team','active','${payer.id}','${original.id}','${price}',to_timestamp(${renewal})),('${cid}','${member}','free','active','${successor.id}',null,null,null);
   INSERT INTO clients(company_id,id,user_id,name) VALUES('${cid}','${client}','${owner}','Shared venue');
   INSERT INTO gig_types(id,user_id,company_id,name,vat_rate) VALUES('${type}','${owner}','${cid}','Concert',0);
   INSERT INTO gigs(id,user_id,company_id,client_id,gig_type_id,date,fee) VALUES('${gig}','${owner}','${cid}','${client}','${type}',current_date,2400);
   INSERT INTO invoices(id,company_id,user_id,client_id,gig_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total)
    VALUES('${invoice}','${cid}','${owner}','${client}','${gig}',1,current_date,current_date+30,2400,0,0,2400);
   UPDATE company_members SET full_name='Fixture Musician' WHERE company_id='${cid}' AND user_id='${owner}';
   INSERT INTO expenses(id,company_id,user_id,gig_id,date,supplier,amount,is_private) VALUES('${receipt}','${cid}','${owner}','${gig}',current_date,'Test hotel',300,true);
   INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed,locale)
   VALUES('${owner}','Test team','','','owner@example.invalid','','','SEK',true,'en'),('${member}','Test team','','','member@example.invalid','','','SEK',true,'en');
   UPDATE company_members SET full_name='Test Successor' WHERE user_id='${member}' AND company_id='${cid}';
   COMMIT;`)
  const early=await fetch(appUrl+'/api/account',{method:'DELETE',headers})
  assert.equal(early.status,409);assert.equal((await early.json()).code,'company_ownership_required')
  const browser=await chromium.launch()
  let offer:string,testPage:{url:string}
  try {
    async function teamPage(cookies:Map<string,string>,width:number){
      const ctx=await browser.newContext({locale:'en-US',viewport:{width,height:900},reducedMotion:'reduce'})
      await ctx.addCookies([...cookies].map(([name,value])=>({name,value,url:appUrl})))
      await ctx.addCookies([{name:'NEXT_LOCALE',value:'en',url:appUrl}]);
      const page=await ctx.newPage();page.setDefaultTimeout(45000)
      await page.goto(appUrl+'/settings?tab=team',{waitUntil:'domcontentloaded',timeout:120000})
      await page.locator('main').waitFor()
      await page.locator('main').screenshot({path:'.release-test/owner-team-opening-'+width+'.png'})
      console.log('Opened team settings', width, new URL(page.url()).pathname)
      return page
    }
    const a=await teamPage(jar,1440)
    await a.getByLabel('Choose an active member').selectOption(member)
    await a.getByRole('button',{name:'Invite to take ownership'}).click()
    await expect(a.getByRole('button',{name:'Withdraw invitation'})).toBeVisible()
    await a.screenshot({path:'../amida/review/business-owner-handover-desktop.png'})
    offer=sql(`SELECT id FROM business_owner_offers WHERE company_id='${cid}'`)
    const m=await teamPage(memberJar,390)
    if (process.argv.includes('--review-invitation')) {
      for (const width of [320,390,1440]) {
        await m.setViewportSize({width,height:900})
        await expect(m.getByText('You’re invited to take over Business.',{exact:false})).toBeVisible()
        const menu=m.getByRole('button',{name:/^Account menu, Test Successor, Cutover test/})
        assert.equal(await menu.locator('.account-menu-symbol').isVisible(),width<375)
        assert.equal(await menu.locator('.account-menu-name').isVisible(),width>=375)
        assert.equal(await menu.locator('.account-menu-company').last().isVisible(),width>=640)
        await menu.click()
        await expect(m.getByRole('menu').getByText('Test Successor',{exact:true})).toBeVisible()
        await expect(m.getByRole('menu').getByText('Cutover test',{exact:true})).toBeVisible()
        await m.keyboard.press('Escape')
        const decline=m.getByRole('button',{name:'Decline invitation',exact:true})
        await decline.focus()
        assert(await decline.evaluate(el=>el===document.activeElement))
        assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        await m.screenshot({path:`../amida/review/business-owner-invitee-${width}.png`,animations:'disabled'})
      }
      await m.getByRole('button',{name:'Decline invitation'}).press('Enter')
      await expect(m.getByRole('button',{name:'Accept invitation'})).toHaveCount(0)
      assert.equal(sql(`SELECT count(*) FROM business_owner_offers WHERE company_id='${cid}'`),'0')
      assert.equal(sql(`SELECT user_id FROM company_members WHERE company_id='${cid}' AND role='owner'`),owner)
      await a.reload()
      await a.getByLabel('Choose an active member').selectOption(member)
      await a.getByRole('button',{name:'Invite to take ownership'}).click()
      await expect(a.getByRole('button',{name:'Withdraw invitation'})).toBeVisible()
      offer=sql(`SELECT id FROM business_owner_offers WHERE company_id='${cid}'`)
      await m.setViewportSize({width:390,height:900})
      await m.reload()
      console.log('PASS: invitee can decline with keyboard; checked 320, 390, 1440 widths; previous owner retained; new invitation available.')
    }
    await m.getByRole('button',{name:'Accept invitation'}).click()
    const pay=m.getByRole('button',{name:'Confirm payment method'})
    await pay.scrollIntoViewIfNeeded()
    await m.screenshot({path:'../amida/review/business-owner-handover-mobile.png'})
    assert(await m.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    const [checkout]=await Promise.all([m.waitForResponse(r=>r.url().endsWith('/api/company/owner-payment')),pay.click()])
    assert.equal(checkout.status(),200)
    await m.waitForURL('https://checkout.stripe.com/**',{waitUntil:'commit',timeout:60000})
    testPage={url:m.url()}
  } catch(e) {for(const ctx of browser.contexts()) for(const pg of ctx.pages()) if(new URL(pg.url()).hostname==='127.0.0.1') console.log('Team page',new URL(pg.url()).pathname,(await pg.locator('main').innerText()).slice(0,1500));throw e} finally {await browser.close()}
  assert.equal(new URL(testPage.url).hostname,'checkout.stripe.com')
  const sessions=await stripe.checkout.sessions.list({customer:successor.id,limit:10})
  const session=sessions.data.find(x=>x.metadata?.offer_id===offer)
  assert(session && session.mode==='setup' && !session.livemode)
  const external=process.argv.includes('--external')
  let setup: Stripe.SetupIntent
  if (external || process.argv.includes('--hosted')) {
    const browser=await chromium.launch()
    let listener:Awaited<ReturnType<typeof startCheckoutListener>>|undefined
    try {
      const page=await browser.newPage({locale:'en-US',viewport:{width:390,height:844},reducedMotion:'reduce'})
      await page.goto(testPage.url,{waitUntil:'domcontentloaded'})
      async function field(label:string){
        let found:Locator|undefined
        await expect.poll(async()=>{for(const frame of page.frames()){
          const input=frame.getByPlaceholder(label,{exact:true}).first()
          if(await input.isVisible()){found=input;return true}
        }return false},{timeout:45000}).toBe(true)
        return found!
      }
      const number=await field('Card number')
      for(const frame of page.frames()){
        const email=frame.getByPlaceholder('you@example.com',{exact:true}).first()
        if(await email.isVisible() && await email.isEditable()) await email.fill(memberEmail)
      }
      await number.fill('5555555555554444')
      await (await field('MM / YY')).fill('1235')
      await (await field('Security code')).fill('123')
      await (await field('First and last name')).fill('Test Musician')
      if (external) listener=await startCheckoutListener(session.id,config,local)
      let submitted=false
      for(const frame of page.frames()){
        const button=frame.locator('button[type="submit"]').last()
        if(await button.isVisible() && await button.isEnabled()){await button.click();submitted=true;break}
      }
      assert(submitted,'Hosted setup submit missing')
      await expect.poll(async()=>(await stripe.checkout.sessions.retrieve(session.id)).status,{timeout:60000}).toBe('complete')
      const completed=await stripe.checkout.sessions.retrieve(session.id)
      assert.equal(typeof completed.setup_intent,'string')
      setup=await stripe.setupIntents.retrieve(completed.setup_intent as string)
      assert.equal(setup.status,'succeeded')
      if (external) await expect.poll(()=>listener?.delivered(),{timeout:90000}).toBe(true)
      console.log('PASS: confirmed the successor card in hosted mobile-width Stripe TEST Checkout.')
    } finally {listener?.close();await browser.close()}
  } else {
    await stripe.checkout.sessions.expire(session.id)
    setup=await stripe.setupIntents.create({customer:successor.id,payment_method:'pm_card_mastercard',payment_method_types:['card'],usage:'off_session',confirm:true,metadata:{offer_id:offer,successor_id:member}})
  }
  if (!external) {
    sql(`UPDATE business_owner_offers SET setup_intent_id='${setup.id}',payment_customer_id='${successor.id}',payment_method_id='${setup.payment_method}',payment_confirmed_at=now() WHERE id='${offer}'`)
    const update=stripe.subscriptions.update.bind(stripe.subscriptions)
    stripe.subscriptions.update=(()=>{throw new Error('test interruption before enabling renewal')}) as typeof update
    await assert.rejects(finishOwnerPayment(stripe,db,offer,setup.id),/test interruption/)
    sql(`DO $$ BEGIN
        BEGIN INSERT INTO account_deletion_progress(user_id) VALUES('${member}');
         RAISE EXCEPTION 'Missing handover guard';
        EXCEPTION WHEN raise_exception THEN
         IF SQLERRM <> 'Finish the pending transfer before starting account deletion' THEN RAISE; END IF;
        END;
      END $$`)
    stripe.subscriptions.update=update
    assert.equal(sql(`SELECT user_id FROM company_members WHERE company_id='${cid}' AND role='owner'`),owner)
    if (process.argv.includes('--paid-restart')) {
      const prepared=sql(`SELECT prepared_subscription FROM business_owner_offers WHERE id='${offer}'`)
      await stripe.testHelpers.testClocks.advance(clock.id,{frozen_time:renewal+10})
      await expect.poll(async()=>(await stripe.testHelpers.testClocks.retrieve(clock.id)).status,{timeout:90000}).toBe('ready')
      assert.equal((await stripe.subscriptions.retrieve(prepared)).status,'canceled')
      // Reflect the former contract's cancellation even if the musician was offline.
      sql(`UPDATE subscriptions SET status='canceled',plan='free' WHERE user_id='${owner}'`)
      const url=appUrl+'/api/company/owner-restart?offer='+offer
      assert.equal((await fetch(url,{method:'POST',headers})).status,409)
      const memberHeaders={cookie:[...memberJar].map(([k,v])=>k+'='+v).join('; ')}
      const blockedPurchase=await fetch(appUrl+'/api/stripe/create-checkout',{
        method:'POST',headers:{...memberHeaders,'content-type':'application/json'},
        body:JSON.stringify({plan:'pro',priceId:config.STRIPE_PRO_MONTHLY_PRICE_ID})})
      assert.equal(blockedPurchase.status,409)
      const review=await fetch(url,{headers:memberHeaders})
      assert.equal(review.status,200);const quote=await review.json()
      assert.equal(quote?.priceId,price, 'Successor should receive current Business price')
      const browser=await chromium.launch()
      let listener:Awaited<ReturnType<typeof startCheckoutListener>>|undefined
      try {
        const ctx=await browser.newContext({locale:'en-US',viewport:{width:390,height:844},reducedMotion:'reduce'})
        await ctx.addCookies([...memberJar].map(([name,value])=>({name,value,url:appUrl})))
        const page=await ctx.newPage();await page.goto(appUrl+'/settings?tab=team')
        const restart=page.getByRole('button',{name:'Review payment and restart Business'})
        await expect(restart).toBeVisible({timeout:45000})
        for(const width of [390,1440]){
          await page.setViewportSize({width,height:900});await restart.scrollIntoViewIfNeeded()
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
          await page.screenshot({path:'../amida/review/business-restart-'+width+'.png'})
        }
        await restart.click()
        await page.waitForURL('https://checkout.stripe.com/**',{waitUntil:'commit',timeout:60000})
        const checkouts=await stripe.checkout.sessions.list({customer:successor.id,status:'open'})
        const session=checkouts.data.find(x=>x.metadata?.purpose==='business_owner_restart')
        assert(session && session.amount_total===quote.amount && session.currency===quote.currency && !session.livemode)
        const retry=await fetch(url,{method:'POST',headers:memberHeaders});assert.equal((await retry.json()).url,session.url)
        assert.equal(sql(`SELECT user_id FROM company_members WHERE company_id='${cid}' AND role='owner'`),owner)
        listener=await startCheckoutListener(session.id,config,local)
        async function cardField(label:string){
          let found:Locator|undefined
          await expect.poll(async()=>{for(const frame of page.frames()){
            const el=frame.getByPlaceholder(label,{exact:true}).first()
            if(await el.isVisible()){found=el;return true}
          }return false},{timeout:45000}).toBe(true)
          return found!
        }
        const num=await cardField('Card number')
        for(const frame of page.frames()){
          const email=frame.getByPlaceholder('you@example.com',{exact:true}).first()
          if(await email.isVisible() && await email.isEditable()) await email.fill(memberEmail)
        }
        await num.fill('4242424242424242')
        await (await cardField('MM / YY')).fill('1235')
        await (await cardField('Security code')).fill('123')
        await (await cardField('First and last name')).fill('Test Successor')
        let submitted=false
        for(const frame of page.frames()){
          const button=frame.locator('button[type="submit"]').last()
          if(await button.isVisible() && await button.isEnabled()){
            console.log('Stripe test confirmation:',(await button.innerText()).trim())
            await button.click();submitted=true;break
          }
        }
        assert(submitted,'Expected a visible Stripe payment confirmation')
        await expect.poll(()=>listener!.delivered(),{timeout:90000}).toBe(true)
        const paid=await stripe.checkout.sessions.retrieve(session.id);assert.equal(paid.payment_status,'paid')
        const contract=await stripe.subscriptions.retrieve(paid.subscription as string)
        assert.equal(sql(`SELECT stripe_subscription_id FROM subscriptions WHERE user_id='${member}' AND status='active' AND plan='team'`),contract.id)
        assert.equal(sql(`SELECT user_id FROM company_members WHERE company_id='${cid}' AND role='owner'`),member)
        assert.equal((await stripe.invoices.list({customer:successor.id})).data.filter(x=>x.amount_paid>0).length,1)
        assert.equal((await stripe.invoices.list({customer:payer.id})).data.filter(x=>x.amount_paid>0).length,1)
        if (testMax) {
          assert.equal(contract.items.data[0].price.id,price)
          assert.equal(Number(sql(`SELECT extract(epoch from paid_max_until) FROM company_seat_entitlements WHERE company_id='${cid}' AND paid_max_contract='${contract.id}' AND paid_max_price='${price}'`)),contract.items.data[0].current_period_end)
          sql(`BEGIN; INSERT INTO company_invitations(company_id,invited_by) SELECT '${cid}','${member}' FROM generate_series(1,8); ROLLBACK;`)
        }
        assert.equal(sql(`SELECT count(*) FROM invoices WHERE id='${invoice}' AND company_id='${cid}'`),'1')
        const replay=JSON.stringify({id:'evt_fixture_'+randomUUID(),type:'checkout.session.completed',created:Math.floor(Date.now()/1000),data:{object:paid}})
        const replayResponse=await fetch(appUrl+'/api/stripe/webhook',{method:'POST',
          headers:{'stripe-signature':stripe.webhooks.generateTestHeaderString({payload:replay,secret:config.STRIPE_WEBHOOK_SECRET}),'content-type':'application/json'},body:replay})
        assert.equal(replayResponse.status,200)
        assert.equal(sql(`SELECT count(*) FROM company_members WHERE company_id='${cid}' AND role='owner'`),'1')
        const removed=await fetch(appUrl+'/api/account',{method:'DELETE',headers})
        assert.equal(removed.status,200)
        assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${owner}'`),'0')
        assert.equal(sql(`SELECT count(*) FROM gigs WHERE id='${gig}' AND company_id='${cid}'`),'1')
        assert.equal(sql(`SELECT total::integer FROM invoices WHERE id='${invoice}' AND company_id='${cid}'`),'2400')
        assert.equal(sql(`SELECT reimbursement_payer_name FROM expenses WHERE id='${receipt}'`),'Fixture Musician')
        console.log('PASS: both contracts expired, only designated successor could reopen; mobile/desktop reviewed; one checkout on retry; one new payment; signed event activated Business and transferred ownership; team invoice retained.')
      } finally {listener?.close();await browser.close()}
      return
    }
    if (afterRenewal) {
      const prepared=sql(`SELECT prepared_subscription FROM business_owner_offers WHERE id='${offer}'`)
      await stripe.subscriptions.update(prepared,{cancel_at_period_end:false})
      for (const time of [renewal+1,renewal+7200]) {
        await stripe.testHelpers.testClocks.advance(clock.id,{frozen_time:time})
        await expect.poll(async()=>(await stripe.testHelpers.testClocks.retrieve(clock.id)).status,{timeout:90000}).toBe('ready')
      }
      if (testMax) {
        const invoices=await stripe.invoices.list({customer:successor.id,subscription:prepared})
        const paid=invoices.data.find(i=>i.status==='paid' && i.amount_paid>0)
        assert(paid)
        await recordPaidMaxInvoice(stripe,db,paid)
        assert.equal(sql(`SELECT count(*) FROM company_seat_entitlements WHERE company_id='${cid}' AND paid_max_contract='${prepared}'`),'0')
      }
      await finishOwnerPayment(stripe,db,offer,setup.id)
      await finishOwnerPayment(stripe,db,offer,setup.id)
      const renewed=await stripe.subscriptions.retrieve(prepared)
      assert.equal(sql(`SELECT status FROM subscriptions WHERE user_id='${member}'`),'active')
      assert.equal(Number(sql(`SELECT extract(epoch from current_period_end) FROM subscriptions WHERE user_id='${member}'`)),renewed.items.data[0].current_period_end)
      if (testMax) {
        assert.equal(Number(sql(`SELECT extract(epoch from paid_max_until) FROM company_seat_entitlements WHERE company_id='${cid}' AND paid_max_contract='${prepared}' AND paid_max_price='${price}'`)),renewed.items.data[0].current_period_end)
        sql(`BEGIN; INSERT INTO company_invitations(company_id,invited_by) SELECT '${cid}','${member}' FROM generate_series(1,8); ROLLBACK;`)
        console.log('PASS: settled Max renewal arrived before handover. Ten seats through the paid renewal after retry.')
      }
      for (const customer of [payer.id,successor.id]) {
        const paid=(await stripe.invoices.list({customer})).data.filter(i=>i.amount_paid>0)
        assert.equal(paid.length,1)
      }
    }
    const payload=JSON.stringify({id:'evt_fixture_'+randomUUID(),type:'checkout.session.completed',created:Math.floor(Date.now()/1000),
      data:{object:{mode:'setup',metadata:session.metadata,setup_intent:setup.id,customer:successor.id}}})
    for(let n=0;n<2;n++){
      const signature=stripe.webhooks.generateTestHeaderString({payload,secret:config.STRIPE_WEBHOOK_SECRET})
      const response=await fetch(appUrl+'/api/stripe/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload})
      assert.equal(response.status,200,'Local signed event: '+await response.clone().text())
    }
  }
  assert.equal(sql(`SELECT user_id FROM company_members WHERE company_id='${cid}' AND role='owner'`),member)
  assert.equal(sql(`SELECT role FROM company_members WHERE company_id='${cid}' AND user_id='${owner}'`),'member')
  assert.equal(sql(`SELECT company_id FROM clients WHERE id='${client}'`),cid)
  const subs=await stripe.subscriptions.list({customer:successor.id,status:'all'})
  assert.equal(subs.data.length,1); assert.equal(subs.data[0].cancel_at_period_end,false)
  assert.equal(subs.data[0].trial_end,renewal); assert.equal((await stripe.subscriptions.retrieve(original.id)).status,'canceled')
  assert.equal(sql(`SELECT stripe_subscription_id FROM subscriptions WHERE user_id='${member}'`),subs.data[0].id)
  if (!afterRenewal) assert.equal((await stripe.invoices.list({customer:successor.id})).data.reduce((n,i)=>n+i.amount_due,0),0)
  const deletion=await fetch(appUrl+'/api/account',{method:'DELETE',headers})
  assert.equal(deletion.status,200,'Former-owner deletion: '+await deletion.clone().text())
  assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${owner}'`),'0')
  assert.equal(sql(`SELECT count(*) FROM gigs WHERE id='${gig}' AND company_id='${cid}'`),'1')
  assert.equal(sql(`SELECT total::integer FROM invoices WHERE id='${invoice}' AND company_id='${cid}'`),'2400')
  assert.equal(sql(`SELECT reimbursement_payer_name FROM expenses WHERE id='${receipt}' AND company_id='${cid}'`),'Fixture Musician')
  assert.equal(sql(`SELECT plan FROM subscriptions WHERE user_id='${member}'`),'team')
  console.log('PASS: former owner deleted via app, team still has Business, shared gig, invoice and named outlay.')
  if (afterRenewal) console.log('PASS: recovered after successor renewal; one paid invoice per customer (original term and next term), correct period, no repeat charge.')
  else if (external) console.log('PASS: genuine signed Stripe TEST event completed ownership transfer in the built app.')
  else console.log('PASS: interrupted provider cutover recovered, replay was a no-op, one new owner and contract, preserved team client, zero due before renewal.')
 } finally {
  await stripe.testHelpers.testClocks.del(clock.id)
  sql(`BEGIN; SELECT set_config('amida.finishing_offer',id::text,true) FROM business_owner_offers WHERE company_id='${cid}'; DELETE FROM business_owner_offers WHERE company_id='${cid}';
    DELETE FROM expenses WHERE company_id='${cid}'; DELETE FROM invoices WHERE company_id='${cid}'; DELETE FROM gigs WHERE company_id='${cid}'; DELETE FROM gig_types WHERE company_id='${cid}'; DELETE FROM clients WHERE company_id='${cid}'; DELETE FROM subscriptions WHERE company_id='${cid}'; DELETE FROM companies WHERE id='${cid}'; DELETE FROM company_settings WHERE user_id IN ('${owner}','${member}'); DELETE FROM auth.users WHERE id IN ('${owner}','${member}'); COMMIT;`)
 }
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
