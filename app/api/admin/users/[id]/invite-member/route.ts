import { NextRequest, NextResponse } from 'next/server'
import { verifyAdmin } from '@/lib/admin'
import { logActivity } from '@/lib/activity'
import { initializeAdminUser, registerAdminSetup, resolveRejectedAdminSetup } from '@/lib/admin-user-setup'
import { createUserSchema } from '@/lib/schemas/admin'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: ownerUserId } = await params
  const auth = await verifyAdmin()
  if (auth instanceof NextResponse) return auth
  const { userId: adminId, supabase } = auth

  const body = await request.json()
  const parsed = createUserSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }
  const { email, password, mode } = parsed.data

  // Find the company for the owner user
  const { data: membership, error: membershipError } = await supabase
    .from('company_members')
    .select('company_id')
    .eq('user_id', ownerUserId)
    .eq('role', 'owner')
    .is('removed_at', null)
    .maybeSingle()

  if (membershipError) return NextResponse.json({ error: 'Company could not be verified' }, { status: 503 })
  if (!membership) {
    return NextResponse.json({ error: 'User has no company' }, { status: 400 })
  }

  // Create or invite the new user
  const requestId = crypto.randomUUID()
  const recorded = await registerAdminSetup(supabase, {
    requestId, adminId: adminId, email, mode, ownerUserId,
  })
  if (!recorded) return NextResponse.json({ error: 'Account setup could not be recorded. No account was created.' }, { status: 503 })

  let newUserId: string
  if (mode === 'create') {
    const { data: newUser, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { amida_admin_request_id: requestId },
    })
    if (error || !newUser.user) {
      await resolveRejectedAdminSetup(supabase, requestId, adminId, error)
      return NextResponse.json({ error: error?.message || 'Failed to create user' }, { status: 500 })
    }
    newUserId = newUser.user.id
  } else {
    const { data: invited, error } = await supabase.auth.admin.inviteUserByEmail(email, {
      data: { amida_admin_request_id: requestId },
      redirectTo: `${process.env.NEXT_PUBLIC_APP_URL || 'https://amida.babalisk.com'}/auth/confirm`,
    })
    if (error || !invited.user) {
      await resolveRejectedAdminSetup(supabase, requestId, adminId, error)
      return NextResponse.json({ error: error?.message || 'Failed to invite user' }, { status: 500 })
    }
    newUserId = invited.user.id
  }

  const configured = await initializeAdminUser(supabase, {
    adminId, userId: newUserId, email, ownerUserId,
  })
  if (!configured) {
    return NextResponse.json({
      error: 'Authentication was created, but member setup could not be confirmed. Do not create another account; setup needs recovery.',
      setupIncomplete: true, userId: newUserId,
    }, { status: 503 })
  }

  await logActivity({
    userId: adminId,
    eventType: 'user_created',
    entityType: 'user',
    entityId: newUserId,
    metadata: { email, mode, invited_to_company: membership.company_id },
  })

  return NextResponse.json({ success: true, userId: newUserId, mode })
}
