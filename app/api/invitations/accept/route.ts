import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (typeof body?.token !== 'string' || !body.token.trim()) {
    return NextResponse.json({ error: 'Token required' }, { status: 400 })
  }
  const { data, error } = await supabase.rpc('accept_company_invitation', { invitation_token: body.token })
  if (error?.code === 'P0228') {
    return NextResponse.json({ error: 'All team seats are in use.', code: 'team_capacity_reached' }, { status: 409 })
  }
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    return NextResponse.json({ error: 'Could not join company' }, { status: 500 })
  }
  const { status, ...result } = data
  return NextResponse.json(result, { status: typeof status === 'number' ? status : 500 })
}
