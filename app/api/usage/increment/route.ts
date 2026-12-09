import { createClient } from '@/lib/supabase/server'
import { incrementUsage, checkUsageLimit } from '@/lib/usage'
import { NextResponse } from 'next/server'
import { incrementUsageSchema } from '@/lib/schemas/usage'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json()
  const parsed = incrementUsageSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid type' }, { status: 400 })
  }

  const { type } = parsed.data

  // Check limit first
  const { allowed, limit } = await checkUsageLimit(user.id, type)
  if (!allowed) {
    return NextResponse.json({ error: 'Limit reached' }, { status: 403 })
  }

  try {
    await incrementUsage(user.id, type, limit)
  } catch (error) {
    const reached = error instanceof Error && error.message === 'Usage limit reached'
    return NextResponse.json({ error: reached ? 'Limit reached' : 'Usage could not be recorded' }, { status: reached ? 403 : 503 })
  }

  return NextResponse.json({ ok: true })
}
