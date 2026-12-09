import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { chromium, expect } from '@playwright/test'

const sql = (q: string) => execFileSync('/opt/homebrew/opt/libpq/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:58322/postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
// Compare a digest of every full row so identical counts cannot mask reassignment.
function legacySnapshot(): {table:string; count:number; fingerprint:string}[] {
  const tables = ['clients','gigs','gig_dates','gig_types','gig_attachments','positions','invoices','invoice_lines','invoice_gigs','expenses','company_settings','exchange_rates','contacts','ai_usage_logs']
  const rows = tables.map(t => `SELECT '${t}' AS "table", count(*) AS count, md5(coalesce(string_agg(to_jsonb(row)::text, '|' ORDER BY to_jsonb(row)::text), '')) AS fingerprint FROM public.${t} row WHERE user_id IS NULL`)
  return JSON.parse(sql(`SELECT json_agg(s ORDER BY s."table") FROM (${rows.join(' UNION ALL ')}) s`))
}
async function main() {
  const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json', 'utf8'))
  assert.equal(config.API_URL, 'http://127.0.0.1:58321')
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const browser = await chromium.launch({headless:true})
  const cases: unknown[] = []
  try { for (const width of [390,1440]) {
  const context = await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'})
  const email = `onboarding-${randomUUID()}@amida.example`, password = randomBytes(24).toString('base64url')
  let id = ''
  const code = 'TEST-' + randomUUID().toUpperCase()
  const legacyBefore = legacySnapshot()
  assert.ok(legacyBefore.some(row => row.count > 0), 'Expected existing test data')
  const counts = () => sql(`SELECT json_build_object('members', (SELECT count(*) FROM company_members WHERE user_id='${id}'), 'settings', (SELECT count(*) FROM company_settings WHERE user_id='${id}' AND onboarding_completed), 'types', (SELECT count(*) FROM gig_types WHERE user_id='${id}'), 'roles', (SELECT count(*) FROM positions WHERE user_id='${id}'), 'completions', (SELECT count(*) FROM onboarding_completions WHERE user_id='${id}'))`)
  try {
    sql(`INSERT INTO invitation_codes(code,max_uses) VALUES('${code}',1)`)
    await context.addCookies([{name:'NEXT_LOCALE', value:'en',url:'http://127.0.0.1:3102'}])
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    await page.goto('http://127.0.0.1:3102/signup')
    await page.locator('#invitationCode').fill(code)
    await page.locator('#companyName').fill('TEST signup ensemble')
    await page.locator('#email').fill(email)
    await page.locator('#password').fill(password)
    await page.getByRole('checkbox').check()
    await page.getByRole('button',{name:'Create account',exact:true}).click()
    await expect(page.getByText('Check your email',{exact:true})).toBeVisible({timeout:45000})
    id = sql(`SELECT id FROM auth.users WHERE email='${email}'`)
    assert.match(id,/^[a-f0-9-]{36}$/)
    assert.equal(sql(`SELECT plan FROM subscriptions WHERE user_id='${id}'`),'free')
    assert.deepEqual(legacySnapshot(),legacyBefore)
    let messageId = ''
    await expect.poll(async () => {
      const messages = await (await fetch('http://127.0.0.1:58324/api/v1/messages')).json()
      messageId = messages.messages.find((m:any)=>m.To.some((t:any)=>t.Address===email))?.ID || ''
      return Boolean(messageId)
    }).toBe(true)
    const msg = await (await fetch('http://127.0.0.1:58324/api/v1/message/'+messageId)).json()
    const link = [...msg.HTML.matchAll(/href="([^"]+)"/g)].map(m=>m[1].replaceAll('&amp;','&')).find(href=>href.includes('/auth/v1/verify'))
    assert.ok(link && new URL(link).origin === config.API_URL)
    await page.goto(link).catch(err=>{if(!String(err).includes('ERR_ABORTED')) throw err})
    await expect(page).toHaveURL(/\/onboarding/,{timeout:30000})
    const next=()=>page.getByRole('button',{name:'Next',exact:true}).click()
    await page.getByRole('button',{name:/Germany/}).click();await next()
    await page.locator('#fullName').fill('TEST onboarding musician')
    await page.locator('#companyName').fill('TEST onboarding ensemble')
    await page.locator('#city').fill('Berlin')
    await next();await page.locator('textarea').fill('TEST violin and piano');await next()
    await page.locator('input').first().fill('TEST custom type');await page.locator('input[type="number"]').fill('12');await page.locator('input').first().press('Enter')
    await next();await page.locator('input').fill('TEST custom role');await page.locator('input').press('Enter')
    await page.getByRole('button',{name:'Get started!',exact:true}).click()
    await expect(page.getByText("You're all set!",{exact:true})).toBeVisible({timeout:30000})
    assert.deepEqual(JSON.parse(counts()),{members:1,settings:1,types:1,roles:1,completions:1})
    assert.equal(sql(`SELECT company_name || ':' || city || ':' || base_currency FROM companies WHERE id=(SELECT company_id FROM company_members WHERE user_id='${id}')`),'TEST onboarding ensemble:Berlin:EUR')
    assert.equal(Number(sql(`SELECT vat_rate FROM gig_types WHERE user_id='${id}'`)),12)
    if(width===390) {
      const small=await page.locator('[class*=onboarding]').first().locator('button:visible').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().height<44||n.getBoundingClientRect().width<44).length)
      assert.equal(small,0,'Mobile completion controls must have 44px touch targets')
    }
    await page.getByRole('button',{name:'Continue with Free',exact:true}).click()
    await page.waitForURL('**/dashboard');await page.reload({waitUntil:'networkidle'})
    assert.ok(new URL(page.url()).pathname==='/dashboard')
    assert.deepEqual(JSON.parse(counts()),{members:1,settings:1,types:1,roles:1,completions:1})
    const newSession = await browser.newContext({viewport:{width,height:900}})
    try {
      const login = await newSession.newPage()
      await login.goto('http://127.0.0.1:3102/login')
      await login.locator('#email').fill(email)
      await login.locator('#password').fill(password)
      await login.locator('button[type=submit]').click()
      await expect(login).toHaveURL(/\/dashboard/,{timeout:30000})
      await expect(login.getByRole('button',{name:/Scan receipt|Skanna kvitto/})).toBeVisible()
    } finally { await newSession.close() }
    assert.equal(sql(`SELECT role FROM company_members WHERE user_id='${id}'`),'owner')
    assert.deepEqual(legacySnapshot(),legacyBefore)
    cases.push({width,registrationCode:true,emailConfirmed:true,onboardingSaved:true,freeWorkspace:true,owner:true,freshLogin:true,legacyRows:legacyBefore.reduce((n,r)=>n+r.count,0),unchangedAllFourteenTables:true})
  } finally {
    await context.close()
    if (!id) id=sql(`SELECT id FROM auth.users WHERE email='${email}'`)
    sql(`DELETE FROM invitation_codes WHERE code='${code}'`)
    if (id) {
    sql(`BEGIN; CREATE TEMP TABLE cleanup_company AS SELECT company_id AS id FROM company_members WHERE user_id='${id}'; DELETE FROM activity_events WHERE user_id='${id}'; DELETE FROM onboarding_completions WHERE user_id='${id}'; DELETE FROM user_categories WHERE user_id='${id}'; DELETE FROM gig_types WHERE user_id='${id}'; DELETE FROM positions WHERE user_id='${id}'; DELETE FROM subscriptions WHERE user_id='${id}'; DELETE FROM company_settings WHERE user_id='${id}'; DELETE FROM company_members WHERE user_id='${id}'; DELETE FROM companies WHERE id IN (SELECT id FROM cleanup_company); COMMIT;`)
    assert.ifError((await admin.auth.admin.deleteUser(id)).error)
    }
  }
  }} finally {await browser.close()}
  fs.writeFileSync('../amida/review/implementation-registration-preserves-legacy-20261205.json',JSON.stringify({localOnly:true,disposableAccountsRemoved:true,cases},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
