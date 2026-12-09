// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@supabase/supabase-js'
import { it, expect } from 'vitest'
import { logActivity } from '@/lib/activity'
import { logAiUsage } from '@/lib/ai/usage-logger'
import { authFetch, TEST_OWNER_ID } from './helpers'
import { OTHER_USER_ID } from './local-config'

const sql = (query: string) => execFileSync('/opt/homebrew/opt/libpq/bin/psql', ['postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c',query], {encoding:'utf8'}).trim()

it('persists activity and AI usage with server credentials and exposes activity through the authorized admin endpoint', async () => {
  const marker = randomUUID()
  try {
    await logActivity({userId:TEST_OWNER_ID,eventType:'settings_changed',entityType:'test',entityId:marker})
    await logAiUsage({userId:TEST_OWNER_ID,usageType:'schedule_parse',model:'claude-haiku-4-5-20251001',inputTokens:100,outputTokens:20,metadata:{marker}})
    expect(sql(`SELECT count(*) FROM activity_events WHERE user_id='${TEST_OWNER_ID}' AND entity_id='${marker}'`)).toBe('1')
    expect(sql(`SELECT input_tokens FROM ai_usage_logs WHERE user_id='${TEST_OWNER_ID}' AND metadata->>'marker'='${marker}'`)).toBe('100')
    const response = await authFetch(`/api/admin/activity?user_id=${TEST_OWNER_ID}&event_type=settings_changed`)
    expect(response.status).toBe(200)
    expect((await response.json()).events.some((event: {entity_id:string})=>event.entity_id===marker)).toBe(true)
  } finally {
    sql(`DELETE FROM activity_events WHERE entity_id='${marker}'; DELETE FROM ai_usage_logs WHERE metadata->>'marker'='${marker}'`)
  }
})

it('creates and updates one persisted heartbeat session', async () => {
  sql(`DELETE FROM user_sessions WHERE user_id='${TEST_OWNER_ID}'`)
  try {
    const first = await authFetch('/api/session/heartbeat',{method:'POST'})
    expect(first.status).toBe(200)
    const created = await first.json()
    expect(created.status).toBe('created');expect(created.session_id).toMatch(/^[0-9a-f-]{36}$/)
    const second = await authFetch('/api/session/heartbeat',{method:'POST'})
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({status:'updated',session_id:created.session_id})
    expect(sql(`SELECT count(*) FROM user_sessions WHERE user_id='${TEST_OWNER_ID}' AND ended_at IS NULL`)).toBe('1')
  } finally { sql(`DELETE FROM user_sessions WHERE user_id='${TEST_OWNER_ID}'`) }
})

it('records a sponsor click without granting callers administrative log reads or another user identity', async () => {
  const id = randomUUID()
  const category = sql('SELECT id FROM instrument_categories LIMIT 1')
  expect(category).toMatch(/^[0-9a-f-]{36}$/)
  const caller = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{auth:{persistSession:false}})
  expect((await caller.auth.signInWithPassword({email:process.env.E2E_EMAIL!,password:process.env.E2E_PASSWORD!})).error).toBeNull()
  try {
    sql(`INSERT INTO sponsors(id,name,instrument_category_id) VALUES('${id}','Local history test','${category}')`)
    const response = await authFetch('/api/sponsor-impression',{method:'POST',body:JSON.stringify({sponsor_id:id,type:'click'})})
    expect(response.status).toBe(200)
    expect(sql(`SELECT impression_type FROM sponsor_impressions WHERE sponsor_id='${id}' AND user_id='${TEST_OWNER_ID}'`)).toBe('click')
    for (const table of ['activity_events','ai_usage_logs','user_sessions','audit_logs']) {
      const read = await caller.from(table).select('id').limit(1)
      expect(read.error?.code).toBe('42501')
    }
    const spoof = await caller.from('sponsor_impressions').insert({sponsor_id:id,user_id:OTHER_USER_ID,impression_type:'click'})
    expect(spoof.error?.code).toBe('42501')
    expect(sql(`SELECT count(*) FROM sponsor_impressions WHERE sponsor_id='${id}'`)).toBe('1')
  } finally {
    sql(`DELETE FROM sponsor_impressions WHERE sponsor_id='${id}'; DELETE FROM sponsors WHERE id='${id}'`)
    await caller.auth.signOut({scope:'local'})
  }
})
