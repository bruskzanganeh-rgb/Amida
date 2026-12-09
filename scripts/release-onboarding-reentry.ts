import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { chromium, expect } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'

const sql = (q: string) => execFileSync('/opt/homebrew/opt/libpq/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:58322/postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
async function main() {
  const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json', 'utf8'))
  assert.equal(config.API_URL, 'http://127.0.0.1:58321')
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const browser = await chromium.launch({headless:true})
  const cases: unknown[] = []
  try { for (const width of [390,1440]) for (const plan of ['free','pro','team']) {
  const context = await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'})
  const email = `onboarding-${randomUUID()}@amida.example`, password = randomBytes(24).toString('base64url')
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  assert.ifError(created.error)
  const id = created.data.user!.id
  const jar = new Map<string, string>()
  const auth = createServerClient(config.API_URL, config.ANON_KEY, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: items => items.forEach(c => jar.set(c.name, c.value)) } })
  const counts = () => sql(`SELECT json_build_object('members', (SELECT count(*) FROM company_members WHERE user_id='${id}'), 'settings', (SELECT count(*) FROM company_settings WHERE user_id='${id}' AND onboarding_completed), 'types', (SELECT count(*) FROM gig_types WHERE user_id='${id}'), 'roles', (SELECT count(*) FROM positions WHERE user_id='${id}'), 'completions', (SELECT count(*) FROM onboarding_completions WHERE user_id='${id}'))`)
  const payload = { full_name: 'TEST onboarding', locale: 'en', company_info: { company_name: 'TEST onboarding company', country_code: 'DE', base_currency: 'EUR', bank_account: 'TEST bank' }, category_ids: [], gig_types: [{ name: 'TEST concert', vat_rate: 12, color: '#123456' }], positions: [{ name: 'TEST musician', sort_order: 0 }] }
  try {
    if(plan!=='free') sql(`INSERT INTO subscriptions(user_id,plan,status) VALUES('${id}','${plan}','active')`)
    assert.ifError((await auth.auth.signInWithPassword({ email, password })).error)
    await context.addCookies([...jar].map(([name,value])=>({name,value,url:'http://127.0.0.1:3102',sameSite:'Lax' as const})))
    await context.addCookies([{name:'NEXT_LOCALE',value:'en',url:'http://127.0.0.1:3102'}])
    const page=await context.newPage();page.setDefaultTimeout(20000)
    await page.goto('http://127.0.0.1:3102/onboarding',{waitUntil:'networkidle',timeout:60000})
    const next=()=>page.getByRole('button',{name:'Next',exact:true}).click()
    await page.getByRole('button',{name:/Germany/}).click();await next()
    await page.locator('#fullName').fill('TEST onboarding musician')
    await page.locator('#companyName').fill('TEST onboarding ensemble')
    await page.locator('#city').fill('Berlin')
    await next();await page.locator('textarea').fill('TEST violin and piano');await next()
    await page.locator('input').first().fill('TEST custom type');await page.locator('input[type="number"]').fill('12');await page.locator('input').first().press('Enter')
    await next();await page.locator('input').fill('TEST custom role');await page.locator('input').press('Enter')
    let failDetails=true,saveRequests=0,savedPayload:any
    page.on('request',req=>{if(new URL(req.url()).pathname==='/api/onboarding/complete'){saveRequests++;savedPayload=req.postDataJSON()}})
    await page.route('**/api/subscription',route=>failDetails?route.fulfill({status:503,contentType:'application/json',body:'{}'}):route.continue())
    await page.route('**/rest/v1/company_settings?*',route=>{
      if(failDetails && new URL(route.request().url()).searchParams.get('select')==='calendar_token')return route.abort()
      return route.continue()
    })
    await page.getByRole('button',{name:'Get started!',exact:true}).click()
    await expect(page.getByText("You're all set!",{exact:true})).toBeVisible({timeout:30000})
    assert.deepEqual(JSON.parse(counts()),{members:1,settings:1,types:1,roles:1,completions:1})
    assert.equal(sql(`SELECT company_name || ':' || city || ':' || base_currency FROM companies WHERE id=(SELECT company_id FROM company_members WHERE user_id='${id}')`),'TEST onboarding ensemble:Berlin:EUR')
    assert.equal(Number(sql(`SELECT vat_rate FROM gig_types WHERE user_id='${id}'`)),12)
    await expect(page.getByRole('alert').filter({hasText:'Your setup is saved.'})).toBeVisible()
    await expect(page.getByRole('button',{name:'Go to dashboard',exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Try Pro free for 14 days',exact:true})).toHaveCount(0)
    failDetails=false
    await page.getByRole('button',{name:'Try again',exact:true}).click()
    await expect(page.getByRole('alert').filter({hasText:'Your setup is saved.'})).toHaveCount(0)
    await expect(page.locator('input[readonly]')).toBeVisible()
    const continueName=plan==='free'?'Continue with Free':'Go to dashboard'
    await expect(page.getByRole('button',{name:continueName,exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Try Pro free for 14 days',exact:true})).toHaveCount(plan==='free'?1:0)
    assert.equal(saveRequests,1,'Optional retry must not resubmit saved setup')
    assert.equal(sql(`SELECT plan FROM subscriptions WHERE user_id='${id}'`),plan)
    await expect(page.locator('header').getByText(plan==='team'?'Business':plan==='pro'?'Pro':'Free',{exact:true})).toBeVisible()
    await expect(page.locator('header').getByText('TEST onboarding ensemble',{exact:true})).toBeVisible()
    if(width===390) {
      const small=await page.locator('[class*=onboarding]').first().locator('button:visible').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().height<44||n.getBoundingClientRect().width<44).length)
      assert.equal(small,0,'Mobile completion controls must have 44px touch targets')
    }
    await page.screenshot({path:`../amida/review/onboarding-complete-${plan}-${width}.png`,animations:'disabled',mask:[page.locator('input[readonly]')]})
    await page.getByRole('button',{name:continueName,exact:true}).click()
    await page.waitForURL('**/dashboard');await page.reload({waitUntil:'networkidle'})
    assert.ok(new URL(page.url()).pathname==='/dashboard')
    assert.deepEqual(JSON.parse(counts()),{members:1,settings:1,types:1,roles:1,completions:1})
    const before=counts()
    const replay=await context.request.post('http://127.0.0.1:3102/api/onboarding/complete',{data:savedPayload})
    assert.equal(replay.status(),200)
    const changed=await context.request.post('http://127.0.0.1:3102/api/onboarding/complete',{data:{...savedPayload,company_info:{...savedPayload.company_info,city:''}}})
    assert.equal(changed.status(),409)
    assert.equal((await changed.json()).code,'already_completed')
    assert.equal(counts(),before)
    assert.equal(sql(`SELECT city FROM companies WHERE id=(SELECT company_id FROM company_members WHERE user_id='${id}')`),'Berlin')
    await page.goto('http://127.0.0.1:3102/onboarding',{waitUntil:'networkidle'})
    await expect(page.getByText('Your setup is already complete. Nothing was changed. Edit your saved details in Settings.',{exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Next',exact:true})).toHaveCount(0)
    await page.screenshot({path:`../amida/review/onboarding-reentry-${plan}-${width}.png`,animations:'disabled',mask:[page.locator('input[readonly]')]})
    await page.getByRole('button',{name:'Edit saved details',exact:true}).click()
    await page.waitForURL('**/settings')
    cases.push({width,reentryDoesNotResave:true,settingsRemainsAccessible:true,changedPayloadRejected:true,cityPreserved:true,identicalRetrySafe:true,plan,optionalFailureKeepsSuccess:true,detailsRetryDoesNotResave:true,correctPlanOffer:true,headerPlanAndCompanyUpdatedWithoutReload:true,allFiveStepsSaved:true,databaseMatches:true,reloadStaysOnDashboard:true,noDuplicates:true})
    console.log('PASS completion plan and optional recovery',plan,width)

  } finally {
    await context.close()
    await auth.auth.signOut({ scope: 'local' })
    sql(`BEGIN; CREATE TEMP TABLE cleanup_company AS SELECT company_id AS id FROM company_members WHERE user_id='${id}'; DELETE FROM activity_events WHERE user_id='${id}'; DELETE FROM onboarding_completions WHERE user_id='${id}'; DELETE FROM user_categories WHERE user_id='${id}'; DELETE FROM gig_types WHERE user_id='${id}'; DELETE FROM positions WHERE user_id='${id}'; DELETE FROM subscriptions WHERE user_id='${id}'; DELETE FROM company_settings WHERE user_id='${id}'; DELETE FROM company_members WHERE user_id='${id}'; DELETE FROM companies WHERE id IN (SELECT id FROM cleanup_company); COMMIT;`)
    assert.ifError((await admin.auth.admin.deleteUser(id)).error)
  }
  }} finally {await browser.close()}
  fs.writeFileSync('../amida/review/implementation-onboarding-reentry-20261204.json',JSON.stringify({localOnly:true,disposableAccountsRemoved:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
