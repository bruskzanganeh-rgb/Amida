import fs from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'

const sql = (q: string) => execFileSync('/opt/homebrew/opt/libpq/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:58322/postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
async function main() {
  const config = JSON.parse(fs.readFileSync('.release-test/supabase/.env.local.status.json', 'utf8'))
  assert.equal(config.API_URL, 'http://127.0.0.1:58321')
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const cases:unknown[]=[]
  for(const provider of ['stripe','apple']) {
  const email = `onboarding-${randomUUID()}@amida.example`, password = randomBytes(24).toString('base64url')
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  assert.ifError(created.error)
  const id = created.data.user!.id
  const jar = new Map<string, string>()
  const auth = createServerClient(config.API_URL, config.ANON_KEY, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: items => items.forEach(c => jar.set(c.name, c.value)) } })
  const counts = () => sql(`SELECT json_build_object('members', (SELECT count(*) FROM company_members WHERE user_id='${id}'), 'settings', (SELECT count(*) FROM company_settings WHERE user_id='${id}' AND onboarding_completed), 'types', (SELECT count(*) FROM gig_types WHERE user_id='${id}'), 'roles', (SELECT count(*) FROM positions WHERE user_id='${id}'), 'completions', (SELECT count(*) FROM onboarding_completions WHERE user_id='${id}'))`)
  const payload = { full_name: 'TEST onboarding', locale: 'en', company_info: { company_name: 'TEST onboarding company', country_code: 'DE', base_currency: 'EUR', bank_account: 'TEST bank' }, category_ids: [], gig_types: [{ name: 'TEST concert', vat_rate: 12, color: '#123456' }], positions: [{ name: 'TEST musician', sort_order: 0 }] }
  try {
    assert.ifError((await auth.auth.signInWithPassword({ email, password })).error)
    sql(`INSERT INTO subscriptions(user_id,plan,status,payment_provider,stripe_subscription_id) VALUES('${id}','pro','active','${provider}',${provider==='stripe'?"'sub_local_guard_test'":'NULL'})`)
    const response=await fetch('http://127.0.0.1:3102/api/account',{method:'DELETE',headers:{Cookie:[...jar].map(([k,v])=>`${k}=${v}`).join('; ')}})
    assert.equal(response.status,409)
    assert.equal((await response.json()).code,'billing_verification_required')
    assert.equal(sql(`SELECT count(*) FROM auth.users WHERE id='${id}'`),'1')
    assert.equal(sql(`SELECT plan||':'||status FROM subscriptions WHERE user_id='${id}'`),'pro:active')
    cases.push({provider,status:409,authAndBillingUnchanged:true})
    console.log('PASS account deletion preflight',provider)

  } finally {
    await auth.auth.signOut({ scope: 'local' })
    sql(`BEGIN; CREATE TEMP TABLE cleanup_company AS SELECT company_id AS id FROM company_members WHERE user_id='${id}'; DELETE FROM activity_events WHERE user_id='${id}'; DELETE FROM onboarding_completions WHERE user_id='${id}'; DELETE FROM user_categories WHERE user_id='${id}'; DELETE FROM gig_types WHERE user_id='${id}'; DELETE FROM positions WHERE user_id='${id}'; DELETE FROM subscriptions WHERE user_id='${id}'; DELETE FROM company_settings WHERE user_id='${id}'; DELETE FROM company_members WHERE user_id='${id}'; DELETE FROM companies WHERE id IN (SELECT id FROM cleanup_company); COMMIT;`)
    assert.ifError((await admin.auth.admin.deleteUser(id)).error)
  }
  }
  fs.writeFileSync('../amida/review/implementation-account-billing-preflight-live-20261204.json',JSON.stringify({localOnly:true,noExternalBillingRequests:true,disposableAccountsRemoved:true,cases,remaining:['Actual cancellation and recoverable account deletion']},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
