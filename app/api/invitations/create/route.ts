import { datedPlan } from '@/lib/effective-subscription'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { platformMailer } from '@/lib/email/mailer'
import { escapeEmailHtml } from '@/lib/email/escape-html'
import { z } from 'zod'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for') || 'unknown'
  const { success } = rateLimit(`invitation:${ip}`, 10, 60_000)
  if (!success) return rateLimitResponse()

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Verify user is a company owner
  const { data: membership, error: membershipError } = await supabase
    .from('company_members')
    .select('company_id, role')
    .eq('user_id', user.id)
    .is('removed_at', null)
    .maybeSingle()

  if (membershipError) {
    return NextResponse.json({ error: 'Could not verify membership' }, { status: 500 })
  }

  if (!membership || membership.role !== 'owner') {
    return NextResponse.json({ error: 'Only company owners can create invitations' }, { status: 403 })
  }

  // Check team subscription
  const { data: subscription, error: subscriptionError } = await supabase
    .from('subscriptions')
    .select('plan, status, payment_provider, current_period_end, admin_override')
    .eq('company_id', membership.company_id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (subscriptionError) {
    return NextResponse.json({ error: 'Could not verify subscription' }, { status: 500 })
  }

  if (datedPlan(subscription) !== 'team') {
    return NextResponse.json({ error: 'Business plan required to invite members' }, { status: 403 })
  }

  const parsed = z.object({ email: z.string().trim().max(254).email().or(z.literal('')).nullish() })
    .safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid invitation recipient' }, { status: 400 })
  const email = parsed.data.email || undefined

  // Create invitation
  const { data: invitation, error } = await supabase
    .from('company_invitations')
    .insert({
      company_id: membership.company_id,
      invited_by: user.id,
      invited_email: email || null,
    })
    .select('id, expires_at')
    .single()

  if (error?.code === 'P0228') {
    return NextResponse.json({ error: 'All team seats are in use.', code: 'team_capacity_reached' }, { status: 409 })
  }
  if (error || !invitation?.id) {
    console.error('Error creating invitation:', error)
    return NextResponse.json({ error: 'Could not create invitation' }, { status: 500 })
  }

  // Token is server-only; members can read invitation metadata, not join secrets.
  const { data: secret, error: secretError } = await createAdminClient()
    .from('company_invitations').select('token').eq('id', invitation.id)
    .eq('company_id', membership.company_id).eq('invited_by', user.id).single()
  if (secretError || !secret?.token) return NextResponse.json({ error: 'Invitation link could not be retrieved' }, { status: 500 })

  const invite = new URL('/signup', process.env.NEXT_PUBLIC_APP_URL || request.url)
  invite.searchParams.set('invite', secret.token)
  const inviteUrl = invite.toString()

  // Send invitation email via Resend if email provided
  let emailSent = false
  if (email) {
    try {
      const serviceSupabase = createAdminClient()
      const [{ data: configRows }, { data: company }] = await Promise.all([
        serviceSupabase.from('platform_config').select('key, value').in('key', ['resend_api_key', 'resend_from_email']),
        supabase.from('companies').select('company_name').eq('id', membership.company_id).single(),
      ])

      const config = Object.fromEntries((configRows || []).map((r) => [r.key, r.value]))

      if (config.resend_api_key || process.env.AMIDA_LOCAL_RELEASE_TEST === '1') {
        const resend = platformMailer(config.resend_api_key)
        const companyName = (company?.company_name || 'Amida').replace(/[\r\n]/g, ' ')
        const fromEmail = config.resend_from_email || 'noreply@babalisk.com'
        const expiresDate = invitation.expires_at
          ? new Date(invitation.expires_at).toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })
          : ''

        const sent = await resend.emails.send({
          from: `${JSON.stringify(companyName)} <${fromEmail}>`,
          to: [email],
          subject: `You've been invited to ${companyName} on Amida`,
          html: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 0;">
              <h2 style="margin: 0 0 16px;">You've been invited!</h2>
              <p style="color: #374151; line-height: 1.6; margin: 0 0 8px;">
                <strong>${escapeEmailHtml(companyName)}</strong> has invited you to join their team on Amida.
              </p>
              <p style="color: #374151; line-height: 1.6; margin: 0 0 24px;">
                Click the button below to create your account and get started.
              </p>
              <a href="${escapeEmailHtml(inviteUrl)}" style="display: inline-block; background: #111827; color: #fff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 500;">
                Accept invitation
              </a>
              ${expiresDate ? `<p style="color: #9ca3af; font-size: 13px; margin-top: 24px;">This invitation expires on ${expiresDate}.</p>` : ''}
            </div>
          `,
        })
        emailSent = !sent.error && typeof sent.data?.id === 'string' && sent.data.id.length > 0
      }
    } catch (emailError) {
      console.error('Failed to send invitation email:', emailError)
    }
  }

  return NextResponse.json({
    id: invitation.id,
    token: secret.token,
    url: inviteUrl,
    expires_at: invitation.expires_at,
    emailSent,
  })
}
