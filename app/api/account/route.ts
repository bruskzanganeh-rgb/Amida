import { inspectDeletionBilling } from '@/lib/account-deletion-billing'
import { deleteAccountSafely } from '@/lib/account-deletion-server'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'

export async function DELETE(request: Request) {
  let deletionStarted = false
  try {
    const supabase = await createServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const expectedUser = request.headers.get('X-Amida-Account')
    if (expectedUser && expectedUser !== user.id) return NextResponse.json({ error: 'Account changed. Reload before trying again.' }, { status: 409 })
    const appleBillingAcknowledged = request.headers.get('X-Amida-Apple-Billing') === 'continues-until-cancelled'
    const userId = user.id
    const admin = createAdminClient()

    // The deletion workflow also protects historical memberships. Check them
    // before inspecting billing or starting a durable deletion job.
    const { data: memberships, error: membershipError } = await admin
      .from('company_members')
      .select('company_id, role, removed_at, full_name')
      .eq('user_id', userId)
    if (membershipError) throw membershipError

    if (memberships?.some(row => row.role === 'owner' && row.removed_at !== null)) {
      return NextResponse.json({ code: 'shared_data_review_required', error: 'Shared company history must be protected before deleting this account.' }, { status: 409 })
    }
    if (memberships && memberships.length > 1) {
      return NextResponse.json({ code: 'shared_data_review_required', error: 'Company ownership must be resolved before deleting this account.' }, { status: 409 })
    }
    const membership = memberships?.[0]
    if (membership?.role === 'member' && !membership.full_name?.trim()) {
      const { count, error } = await admin.from('expenses').select('id', {count:'exact', head:true})
        .eq('company_id', membership.company_id).eq('user_id', userId).eq('is_private', true)
      if (error || count === null) throw error || new Error('Reimbursement history unavailable')
      if (count > 0) {
        const input = await request.json().catch(() => null)
        const name = typeof input?.payerName === 'string' ? input.payerName.trim() : ''
        if (!name || name.length > 150) {
          return NextResponse.json({ code: 'reimbursement_name_required' }, { status: 409 })
        }
        let update = admin.from('company_members').update({ full_name: name })
          .eq('company_id', membership.company_id).eq('user_id', userId).eq('role', 'member')
        update = membership.full_name === null ? update.is('full_name', null) : update.eq('full_name', membership.full_name)
        const { data: saved, error: saveError } = await update.select('user_id').maybeSingle()
        if (saveError || saved?.user_id !== userId) throw new Error('Reimbursement name could not be confirmed')
      }
    }
    if (membership?.role === 'owner') {
      const { count, error } = await admin.from('company_members')
        .select('*', { count: 'exact', head: true }).eq('company_id', membership.company_id)
      if (error || count === null) throw error || new Error('Membership count unavailable')
      if (count > 1) {
        return NextResponse.json({ code: 'company_ownership_required', error: 'Company ownership must be resolved before deleting this account.' }, { status: 409 })
      }
    }

    const { data: subscription, error: subscriptionError } = await admin.from('subscriptions')
      .select('stripe_customer_id, stripe_subscription_id, apple_transaction_id, payment_provider, status').eq('user_id', userId).maybeSingle()
    if (subscriptionError) throw subscriptionError
    // Read-only check before freezing: known obligations must not lock users
    // out of resolving billing. Settlement repeats this under the deletion fence.
    try {
      await inspectDeletionBilling(userId, {
        provider: subscription?.payment_provider || 'none',
        customerId: subscription?.stripe_customer_id || null,
        subscriptionId: subscription?.stripe_subscription_id || null,
        appleTransactionId: subscription?.apple_transaction_id || null,
        appleBillingAcknowledged,
      })
    } catch {
      return NextResponse.json({ code: 'billing_verification_required', error: 'Billing must be resolved before deleting this account.' }, { status: 409 })
    }

    deletionStarted = true
    const result = await deleteAccountSafely(admin, userId, process.env.NEXT_PUBLIC_SUPABASE_URL!, appleBillingAcknowledged)
    if (result === 'busy') return NextResponse.json({ code: 'deletion_in_progress', error: 'Account deletion is already in progress. Please retry shortly.' }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('Account deletion error:', err)
    return NextResponse.json({ error: 'Account deletion could not be completed.', ...(deletionStarted ? { code: 'deletion_incomplete' } : {}) }, { status: 500 })
  }
}
