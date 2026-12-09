import { NextResponse } from 'next/server'
import { z } from 'zod'
import { verifyAdmin } from '@/lib/admin'
import { initializeAdminUser } from '@/lib/admin-user-setup'

export async function GET() {
  const auth = await verifyAdmin()
  if (auth instanceof NextResponse) return auth
  const { data, error } = await auth.supabase.rpc('admin_setup_recovery', { p_admin_id: auth.userId })
  if (error || !data) return NextResponse.json({ error: 'Pending account setup could not be loaded' }, { status: 503 })
  return NextResponse.json({ requests: data }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  const auth = await verifyAdmin()
  if (auth instanceof NextResponse) return auth
  const parsed = z.object({ requestId: z.string().uuid() }).strict().safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'A valid setup request is required' }, { status: 400 })
  const { data, error } = await auth.supabase.rpc('admin_setup_recovery', { p_admin_id: auth.userId })
  if (error || !data) return NextResponse.json({ error: 'Pending account setup could not be verified' }, { status: 503 })
  const pending = data.find(row => row.request_id === parsed.data.requestId)
  if (!pending) return NextResponse.json({ error: 'Setup request is no longer pending or is unavailable' }, { status: 409 })
  if (!pending.user_id) return NextResponse.json({ error: 'Authentication result is not confirmed. Check again; do not create another account.' }, { status: 409 })
  // All identity and company fields come from the server-owned request. Recovery
  // never creates an authentication identity or sends another invitation.
  const confirmed = await initializeAdminUser(auth.supabase, {
    adminId: auth.userId, userId: pending.user_id, email: pending.email,
    companyName: pending.company_name, ownerUserId: pending.owner_user_id || undefined,
  })
  if (!confirmed) return NextResponse.json({ error: 'Setup is still unconfirmed. You can retry safely.', setupIncomplete: true }, { status: 503 })
  return NextResponse.json({ success: true, userId: pending.user_id })
}
