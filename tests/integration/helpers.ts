/**
 * Integration test helpers — authenticated fetch against the isolated local server
 *
 * Next.js API routes use cookie-based auth via @supabase/ssr.
 * We sign in via Supabase JS, then format the session as the same
 * base64url-chunked cookies that the browser client would set.
 */
import { createClient } from '@supabase/supabase-js'
import {createServerClient} from '@supabase/ssr'
import {execFileSync} from 'node:child_process'
import {BASE_URL,TEST_COMPANY_ID,TEST_OWNER_ID} from './local-config'
export {BASE_URL,TEST_COMPANY_ID,TEST_OWNER_ID}

export function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Missing SUPABASE env vars')
  return createClient(url, key)
}

let cachedCookie:string|null=null
async function getAuthCookie():Promise<string>{
 if(cachedCookie) return cachedCookie
 const jar=new Map<string,string>()
 const client=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:values=>values.forEach(({name,value})=>jar.set(name,value))}})
 const {error}=await client.auth.signInWithPassword({email:process.env.E2E_EMAIL!,password:process.env.E2E_PASSWORD!})
 if(error) throw new Error('Isolated test login failed')
 cachedCookie=[...jar].map(([name,value])=>`${name}=${value}`).join('; ')
 return cachedCookie
}

/** Fetch API route with cookie-based auth */
export async function authFetch(path: string, options: RequestInit = {}) {
  const cookie = await getAuthCookie()
  return fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : {'Content-Type': 'application/json'}),
      'Cookie': cookie,
      ...(options.headers as Record<string, string>),
    },
  })
}

// Fixture maintenance uses psql rather than broadening service-role grants.
function fixtureSql(query:string){execFileSync('/opt/homebrew/opt/libpq/bin/psql',['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query],{stdio:'pipe'})}
export async function resetUsageTracking(){fixtureSql(`DELETE FROM usage_tracking WHERE user_id='${TEST_OWNER_ID}'`)}
export async function setTestPlan(plan:'free'|'pro'|'team'){
 if(!['free','pro','team'].includes(plan))throw new Error('Invalid test plan')
 fixtureSql(`UPDATE subscriptions SET plan='${plan}',status='active' WHERE user_id='${TEST_OWNER_ID}' AND company_id='${TEST_COMPANY_ID}'`)
}
