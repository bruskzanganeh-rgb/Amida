import { createAdminClient } from '@/lib/supabase/admin'
import { resolvePlan, type Plan } from '@/lib/subscription-utils'
import type { Database } from '@/lib/types/supabase'

type Subscription = Database['public']['Tables']['subscriptions']['Row']

type EntitlementFields = Pick<Subscription, 'plan' | 'status' | 'payment_provider' | 'current_period_end' | 'admin_override'>

export function datedPlan(subscription: EntitlementFields | null, now = Date.now()): Plan {
  if (subscription?.payment_provider === 'apple' && !subscription.admin_override) {
    const end = subscription.current_period_end && Date.parse(subscription.current_period_end)
    if (!end || !Number.isFinite(end) || end <= now) return 'free'
  }
  return resolvePlan(subscription?.plan, subscription?.status)
}

// A signup-created member row is not an independent purchase.
export function personalPlan(subscription: Subscription | null, ownsCompany: boolean): Plan {
  if (subscription?.plan === 'team' && !ownsCompany && !subscription.stripe_subscription_id &&
      !subscription.admin_override && subscription.payment_provider !== 'apple') return 'free'
  return datedPlan(subscription)
}

export async function getEffectiveSubscription(userId: string, admin = createAdminClient()) {
  const [ownResult, membershipResult] = await Promise.all([
    admin.from('subscriptions').select('*').eq('user_id', userId).maybeSingle(),
    admin.from('company_members').select('company_id, role').eq('user_id', userId).is('removed_at', null).maybeSingle(),
  ])
  if (ownResult.error || membershipResult.error) throw new Error('Could not verify subscription membership')
  const subscription = ownResult.data
  const membership = membershipResult.data
  let plan = personalPlan(subscription, membership?.role === 'owner')
  if (membership?.role === 'member') {
    const owner = await admin.from('company_members').select('user_id')
      .eq('company_id', membership.company_id).eq('role', 'owner').is('removed_at', null).maybeSingle()
    if (owner.error) throw new Error('Could not verify company owner')
    if (owner.data) {
      const companySubscription = await admin.from('subscriptions').select('plan,status,payment_provider,current_period_end,admin_override')
        .eq('user_id', owner.data.user_id).eq('company_id', membership.company_id).maybeSingle()
      if (companySubscription.error) throw new Error('Could not verify company subscription')
      if (datedPlan(companySubscription.data) === 'team') plan = 'team'
    }
  }
  // Only return the caller's own billing details, never the owner's payment identifiers.
  return { subscription, plan }
}
