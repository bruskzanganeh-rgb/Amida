import { createClient } from '@supabase/supabase-js'
import { createClient as createSessionClient } from '@/lib/supabase/server'
import { validSetupProof } from '@/lib/auth/setup-proof'
import { NextResponse } from 'next/server'
import { authSetupSchema } from '@/lib/schemas/auth'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

// Uses service_role key to bypass RLS — needed because after signUp()
// there's no session yet (email confirmation required), so auth.uid() is NULL.
export async function POST(request: Request) {
  try {
    const ip = request.headers.get('x-forwarded-for') || 'unknown'
    if (!rateLimit(`auth-setup:${ip}`, 10, 60_000).success) return rateLimitResponse()

    const body = await request.json().catch(() => ({}))
    const parsed = authSetupSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid data' }, { status: 400 })
    }

    const { user_id, setup_token, company_name, invitation_code, invitation_token } = parsed.data

    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

    // Verify the user exists in auth.users
    const { data: user } = await supabase.auth.admin.getUserById(user_id)
    if (!user?.user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const sessionClient = await createSessionClient()
    const { data: session } = await sessionClient.auth.getUser()
    const ownsSession = session.user?.id === user_id
    if (!ownsSession && !validSetupProof(setup_token, user.user.user_metadata?.setup_token, user.user.created_at)) {
      return NextResponse.json({ error: 'Registration ownership required' }, { status: 403 })
    }

    const { data: result, error: setupError } = await supabase.rpc('complete_registration', {
      p_user_id: user_id,
      p_company_name: company_name || '',
      p_invitation_code: invitation_code || null,
      p_invitation_token: invitation_token || null,
    })
    if (setupError || !result) {
      console.error('Registration transaction failed:', setupError)
      return NextResponse.json({ error: 'Failed to complete registration' }, { status: 500 })
    }
    if (result.ok !== true) {
      return NextResponse.json({ error: result.error || 'Registration incomplete' }, { status: result.status || 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('Auth setup error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
