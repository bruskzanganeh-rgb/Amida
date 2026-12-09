import { NextResponse } from 'next/server'
import { verifyAdmin } from '@/lib/admin'
import { configSchema } from '@/lib/schemas/admin'

export async function GET() {
  const auth = await verifyAdmin()
  if (auth instanceof NextResponse) return auth
  const { supabase } = auth

  const { data, error } = await supabase
    .from('platform_config')
    .select('key, value, updated_at')

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ config: data })
}

export async function PUT(request: Request) {
  const auth = await verifyAdmin()
  if (auth instanceof NextResponse) return auth
  const { supabase } = auth

  const body = await request.json().catch(() => null)
  const entries = Array.isArray(body) ? body : [body]
  if (!entries.length || entries.length > 200) return NextResponse.json({ error: 'Invalid settings' }, {status: 400})
  const rows = []
  const updated_at = new Date().toISOString()
  for (const entry of entries) {
    const parsed = configSchema.safeParse(entry)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, {status: 400})
    rows.push({ ...parsed.data, updated_at })
  }

  const { error } = await supabase.from('platform_config').upsert(rows)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
