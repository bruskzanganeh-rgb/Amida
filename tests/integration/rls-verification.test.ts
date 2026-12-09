/** Inspect real catalog metadata; permission errors must be authorization errors.
 * Tenant read/write behavior is covered by rls-isolation with actual fixtures.
 */
import {describe,it,expect} from 'vitest'
import {createClient} from '@supabase/supabase-js'
import {execFileSync} from 'node:child_process'
import './local-config'
const ALL_TABLES = [
  'gigs',
  'gig_dates',
  'gig_types',
  'gig_attachments',
  'clients',
  'invoices',
  'invoice_lines',
  'invoice_gigs',
  'invoice_reminders',
  'expenses',
  'positions',
  'companies',
  'company_members',
  'company_settings',
  'company_invitations',
  'subscriptions',
  'usage_tracking',
  'activity_events',
  'api_keys',
  'ai_usage_logs',
  'user_sessions',
  'platform_config',
  'contacts',
  'exchange_rates',
  'admin_users',
  'audit_logs',
  'instruments',
  'instrument_categories',
  'user_instruments',
  'organizations',
  'organization_members',
  'invitation_codes',
  'sponsors',
  'sponsor_impressions',
] as const
const sql=(q:string)=>execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],{encoding:'utf8'}).trim()
const rows=JSON.parse(sql(`SELECT json_agg(json_build_object('name',c.relname,'rls',c.relrowsecurity,'anon_read',has_table_privilege('anon',c.oid,'SELECT'))) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'`)) as {name:string;rls:boolean;anon_read:boolean}[]
const anon=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{auth:{persistSession:false,autoRefreshToken:false}})
describe('Actual database security metadata',()=>{
 it('includes all previously protected tables',()=>{
  expect(rows.length).toBeGreaterThanOrEqual(ALL_TABLES.length)
  for(const name of ALL_TABLES)expect(rows.some(r=>r.name===name),name).toBe(true)
 })
 for(const row of rows)it(`${row.name}: row security is enabled`,()=>expect(row.rls).toBe(true))
})
describe('Anonymous direct table access',()=>{
 // Current application obtains public configuration through allowlisted server
 // endpoints, tested in tiers-api. Do not broaden grants for an old test assumption.
 for(const row of rows){
  it(`${row.name}: read denied with authorization error`,async()=>{
   const {data,error}=await anon.from(row.name).select('*').limit(1)
   expect(error?.code).toBe('42501');expect(data).toBeNull()
  })
  it(`${row.name}: insert denied for authorization, not missing fields`,async()=>{
   const {error}=await anon.from(row.name).insert({})
   expect(error?.code).toBe('42501')
  })
 }
})
