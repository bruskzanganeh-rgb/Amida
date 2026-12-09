import { createHash, randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

// Issued while still signed in, before any destructive operation.
export async function POST() {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) return reply({ error: 'Unauthorized' }, 401)
  if (!rateLimit(`deletion-receipt:${user.id}`, 10, 3600000).success) return rateLimitResponse()
  const token = randomBytes(32).toString('hex')
  const saved = await createAdminClient().rpc('issue_account_deletion_receipt', { p_user_id: user.id, p_token_hash: hash(token) })
  if (saved.error || saved.data !== true) return reply({ error: 'Deletion confirmation could not be prepared.' }, 503)
  return reply({ token, userId: user.id })
}

// Opaque receipt allows confirmation only, never account reads or deletion.
export async function PUT(request: Request) {
  const body = await request.json().catch(() => null)
  if (typeof body?.token !== 'string' || !/^[0-9a-f]{64}$/.test(body.token)) return reply({ error: 'Invalid receipt' }, 400)
  const result = await createAdminClient().rpc('check_account_deletion_receipt', { p_token_hash: hash(body.token) })
  if (result.error) return reply({ error: 'Confirmation unavailable' }, result.error.code === '42501' ? 404 : 503)
  if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data) || typeof result.data.completed !== 'boolean') return reply({ error: 'Confirmation unavailable' }, 503)
  return reply({ completed: result.data.completed })
}
