import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { z } from 'zod'

const inputSchema = z.object({ full_name: z.string().max(200).optional(), phone: z.string().max(100).optional() })

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = inputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid data' }, { status: 400 })
  try {
    const { data, error } = await createAdminClient().rpc('complete_member_setup', {
      p_user_id: user.id,
      p_payload: parsed.data,
    })
    if (error?.code === '42501') return NextResponse.json({ error: 'Active membership required' }, { status: 403 })
    if (error || !data || typeof data !== 'object' || Array.isArray(data) || data.ok !== true) {
      return NextResponse.json({ error: 'Could not save settings' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Could not save settings' }, { status: 500 })
  }
}
