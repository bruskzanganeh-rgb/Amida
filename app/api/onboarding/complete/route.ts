import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'
import { logActivity } from '@/lib/activity'
import { completeOnboardingSchema } from '@/lib/schemas/onboarding'

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const parsed = completeOnboardingSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid data', details: parsed.error.flatten().fieldErrors }, { status: 400 })
  }

  // The server-only function validates membership and commits every required
  // write together. Identical retries return the previous successful result.
  const admin = createAdminClient()
  try {
    const { data, error } = await admin.rpc('complete_onboarding', {
      p_user_id: user.id,
      p_payload: parsed.data,
    })
    if (error?.code === 'P0001' && error.message === 'ONBOARDING_ALREADY_COMPLETED') {
      return NextResponse.json({ code: 'already_completed', error: 'Setup is already complete. Edit your details in Settings.' }, { status: 409 })
    }
    if (error || !data || typeof data !== 'object' || Array.isArray(data) || data.ok !== true) {
      return NextResponse.json({ error: 'Could not complete setup. Please try again.' }, { status: 500 })
    }
    if (!data.replayed) {
      await logActivity({ userId: user.id, eventType: 'onboarding_completed', entityType: 'user', entityId: user.id })
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Could not complete setup. Please try again.' }, { status: 500 })
  }
}
