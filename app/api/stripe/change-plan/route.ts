import { createAdminClient } from '@/lib/supabase/admin'
import { currentBillingProvider } from '@/lib/subscription-provider'
import { randomUUID } from 'node:crypto'
import type Stripe from 'stripe'
import { saveSubscription } from '@/lib/save-subscription'
import { storedStripeStatus } from '@/lib/stripe-status'
import { subscriptionPeriod } from '@/lib/stripe-period'
import { createClient } from '@/lib/supabase/server'
import { getStripe, getPlanFromPriceId } from '@/lib/stripe'
import { NextResponse } from 'next/server'
import { rateLimit, rateLimitResponse } from '@/lib/rate-limit'

const PRICE_IDS: Record<string, string | undefined> = {
  'pro-monthly': process.env.STRIPE_PRO_MONTHLY_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID,
  'pro-yearly': process.env.STRIPE_PRO_YEARLY_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_PRO_YEARLY_PRICE_ID,
  'team-max-monthly': process.env.STRIPE_TEAM_MAX_MONTHLY_PRICE_ID,
  'team-max-yearly': process.env.STRIPE_TEAM_MAX_YEARLY_PRICE_ID,
  'team-monthly': process.env.STRIPE_TEAM_MONTHLY_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID,
  'team-yearly': process.env.STRIPE_TEAM_YEARLY_PRICE_ID || process.env.NEXT_PUBLIC_STRIPE_TEAM_YEARLY_PRICE_ID,
}

function hasScheduledPrice(schedule: Stripe.SubscriptionSchedule, priceId: string) {
  const phase = schedule.phases[1]
  const price = phase?.items[0]?.price
  return schedule.status === 'active' && schedule.end_behavior === 'release' &&
    schedule.phases.length === 2 && phase.items.length === 1 &&
    (typeof price === 'string' ? price : price?.id) === priceId && phase.items[0].quantity === 1
}

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for') || 'unknown'
  const { success: rl } = rateLimit(`change-plan:${ip}`, 5, 60_000)
  if (!rl) return rateLimitResponse()

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const { plan, interval, preview, quote } = body || {}
  if (!plan || !interval) {
    return NextResponse.json({ error: 'plan and interval are required' }, { status: 400 })
  }

  const standardRequested = plan === 'team-standard'
  const priceId = PRICE_IDS[`${standardRequested ? 'team' : plan}-${interval}`]
  if (!priceId) {
    return NextResponse.json({ error: 'Invalid plan/interval combination' }, { status: 400 })
  }

  const wantsMax = plan === 'team-max'
  const targetPlan = wantsMax || standardRequested ? 'team' : plan as string

  // For team plan, verify the user is a company owner
  if (targetPlan === 'team') {
    const { data: membership, error: membershipError } = await supabase
      .from('company_members')
      .select('role')
      .eq('user_id', user.id)
      .is('removed_at', null)
      .maybeSingle()

    if (membershipError) return NextResponse.json({ error: 'Could not verify ownership' }, { status: 500 })

    if (!membership || membership.role !== 'owner') {
      return NextResponse.json({ error: 'Only company owners can subscribe to team plan' }, { status: 403 })
    }
  }

  // Get current subscription
  const { data: sub, error: subscriptionError } = await supabase
    .from('subscriptions')
    .select('stripe_subscription_id, stripe_customer_id, status, payment_provider')
    .eq('user_id', user.id)
    .single()

  if (subscriptionError) return NextResponse.json({ error: 'Could not load subscription' }, { status: 500 })

  if (currentBillingProvider(sub) === 'apple') {
    return NextResponse.json({ error: 'Manage your existing subscription in the App Store' }, { status: 409 })
  }
  if (!sub?.stripe_subscription_id) {
    return NextResponse.json({ error: 'No active Stripe subscription to modify' }, { status: 400 })
  }

  // Determine current plan
  const { data: currentSub, error: currentError } = await supabase.from('subscriptions').select('plan').eq('user_id', user.id).maybeSingle()

  if (currentError || !currentSub) return NextResponse.json({ error: 'Could not verify current plan' }, { status: 500 })

  const currentPlan = currentSub?.plan || 'free'
  const isDowngrade = currentPlan === 'team' && targetPlan === 'pro'

  // Block team→pro downgrade while extra members exist. Pro is single-user,
  // so silently letting the schedule activate would either revoke other
  // members or lock them in a paid feature with no plan — both surprising.
  // Force the owner to remove members explicitly first.
  if (isDowngrade) {
    const { data: members, error: membersError } = await supabase
      .from('company_members')
      .select('user_id, role')
      .is('removed_at', null)
      .order('role', { ascending: true }) // owners first if any tie
    if (membersError) return NextResponse.json({ error: 'Could not verify active members' }, { status: 500 })
    const memberCount = members?.length || 0
    if (memberCount > 1) {
      return NextResponse.json(
        {
          error: 'remove_members_first',
          message: `Pro is a single-user plan. Remove ${memberCount - 1} member(s) before downgrading.`,
          memberCount,
        },
        { status: 409 },
      )
    }
  }

  try {
    const stripe = getStripe()
    const stripeSub = await stripe.subscriptions.retrieve(sub.stripe_subscription_id)
    const stripeCustomerId = typeof stripeSub.customer === 'string'
      ? stripeSub.customer : stripeSub.customer.id
    if (!sub.stripe_customer_id || stripeCustomerId !== sub.stripe_customer_id) {
      return NextResponse.json({ error: 'Could not verify subscription ownership' }, { status: 409 })
    }
    // Recover outstanding payments before changing a plan. Never grant paid
    // access merely because a price change on an inactive subscription succeeds.
    if (!['active', 'trialing'].includes(stripeSub.status)) {
      return NextResponse.json({ error: 'Resolve your subscription payment or status before changing plan' }, { status: 409 })
    }
    const itemId = stripeSub.items.data[0]?.id

    if (!itemId) {
      return NextResponse.json({ error: 'No subscription item found' }, { status: 400 })
    }

    const maxPrice = stripeSub.items.data[0]?.price.id
    const fromMax = !!maxPrice && [PRICE_IDS['team-max-monthly'], PRICE_IDS['team-max-yearly']].includes(maxPrice)
    const toStandard = fromMax && targetPlan === 'team' && !wantsMax
    if (standardRequested && !toStandard) return NextResponse.json({error:'Refresh your current plan'}, {status:409})
    if (toStandard && (interval !== 'monthly' || preview || !standardRequested || stripeSub.pending_update ||
        stripeSub.cancel_at_period_end || stripeSub.items.data.length !== 1)) {
      return NextResponse.json({error:'Review the current Business Max terms before switching'}, {status:409})
    }
    if (isDowngrade || toStandard) {
      const pendingPlan = toStandard ? 'team-standard' : targetPlan
      // Schedule downgrade at period end using Stripe Subscription Schedules
      const currentPriceId = stripeSub.items.data[0]?.price.id

      const attemptPrefix = `amida-downgrade/${sub.stripe_subscription_id}/${priceId}/`
      let schedule: Stripe.SubscriptionSchedule | undefined
      if (stripeSub.schedule) {
        const existingId = typeof stripeSub.schedule === 'string' ? stripeSub.schedule : stripeSub.schedule.id
        const existing = await stripe.subscriptionSchedules.retrieve(existingId)
        if (!hasScheduledPrice(existing, priceId)) {
          // Stripe can create the shell before the connection drops. Its creation event
          // identifies the original app request, including the exact target price.
          let ownAttempt = false
          const item = existing.phases[0]?.items?.[0]
          const existingPrice = typeof item?.price === 'string' ? item.price : item?.price?.id
          if (existing.status === 'active' && existing.phases.length === 1 && existing.phases[0].items.length === 1 &&
              item?.quantity === 1 && existingPrice === currentPriceId && existing.phases[0].end_date === stripeSub.items.data[0].current_period_end) {
            const events = stripe.events.list({
              type:'subscription_schedule.created', created:{gte:existing.created-1,lte:existing.created+60}, limit:100,
            })
            for await (const event of events) {
              if (event.type === 'subscription_schedule.created' && event.data.object.id === existing.id) {
                ownAttempt = event.request?.idempotency_key?.startsWith(attemptPrefix) === true
                break
              }
            }
          }
          if (!ownAttempt) return NextResponse.json({ error: 'An existing subscription change requires review before scheduling another' }, { status: 409 })
        }
        schedule = existing
      }
      if (toStandard) {
        const reserved = await createAdminClient().rpc('reserve_standard_team_capacity', {
          p_owner:user.id, p_contract:stripeSub.id, p_max_price:maxPrice!,
        })
        if (reserved.error) return NextResponse.json({error:'Could not reserve the Standard team places'}, {status:409})
        if (!reserved.data) return NextResponse.json({error:'standard_seats_in_use'}, {status:409})
      }
      if (schedule && hasScheduledPrice(schedule, priceId)) {
        await saveSubscription(user.id, {pending_plan:pendingPlan})
        return NextResponse.json({success:true,scheduled:true,plan:targetPlan})
      }
      if (!schedule) {
        schedule = await stripe.subscriptionSchedules.create({
          from_subscription: sub.stripe_subscription_id,
        }, {idempotencyKey:attemptPrefix+randomUUID()})
      }

      try {
        await stripe.subscriptionSchedules.update(schedule.id, {
          end_behavior: 'release',
          phases: [
            {
              items: [{ price: currentPriceId, quantity: 1 }],
              start_date: schedule.phases[0].start_date,
              end_date: schedule.phases[0].end_date,
            },
            {
              items: [{ price: priceId, quantity: 1 }],
            },
          ],
        })
      } catch (error) {
        // A missing response may follow a successful update. Read the schedule before undoing anything.
        const observed = await stripe.subscriptionSchedules.retrieve(schedule.id).catch(() => null)
        if (!observed || observed.status !== 'active') {
          return NextResponse.json({ error: 'Could not confirm the scheduled change. Check your plan and try again.' }, { status: 503 })
        }
        if (!hasScheduledPrice(observed, priceId)) {
          if (observed.phases.length !== 1) {
            return NextResponse.json({ error: 'An existing subscription change requires review.' }, { status: 409 })
          }
          if (error && typeof error === 'object' &&
              (('type' in error && ['StripeConnectionError','StripeAPIError'].includes(String(error.type))) ||
               ('statusCode' in error && Number(error.statusCode) >= 500))) {
            return NextResponse.json({error:'Stripe is still confirming the change. Please try again.'}, {status:503})
          }
          try {
            await stripe.subscriptionSchedules.release(schedule.id)
          } catch {
            return NextResponse.json({ error: 'Could not restore the previous schedule. Please contact support before trying again.' }, { status: 503 })
          }
          return NextResponse.json({ error: 'The plan change was not completed; please try again.' }, { status: 503 })
        }
      }

      // Store pending downgrade in DB
      await saveSubscription(user.id, { pending_plan: pendingPlan })

      return NextResponse.json({ success: true, scheduled: true, plan: targetPlan })
    } else {
      // Business upgrades are invoiced immediately and remain pending until paid.
      const immediateBusiness = targetPlan === 'team' && (currentPlan === 'pro' || wantsMax)
      if (preview === true && !immediateBusiness) return NextResponse.json({error:'Refresh your subscription before changing plan'}, {status:409})
      if (immediateBusiness) {
        if (stripeSub.pending_update) {
          if (!stripeSub.pending_update.subscription_items?.some(item => item.price.id === priceId)) return NextResponse.json({error: 'A different subscription change is already pending'}, {status:409})
          const invoiceId = typeof stripeSub.latest_invoice === 'string' ? stripeSub.latest_invoice : stripeSub.latest_invoice?.id
          const invoice = invoiceId ? await stripe.invoices.retrieve(invoiceId) : null
          if (invoice?.status === 'open' && invoice.hosted_invoice_url) return NextResponse.json({ paymentPending: true, paymentUrl: invoice.hosted_invoice_url })
          return NextResponse.json({ error: 'A subscription change is awaiting payment confirmation' }, { status: 409 })
        }
        if (stripeSub.items.data[0]?.price.id === priceId) {
          await saveSubscription(user.id, {plan: targetPlan, status: storedStripeStatus(stripeSub.status), ...subscriptionPeriod(stripeSub), stripe_price_id: priceId, pending_plan: null, cancel_at_period_end: stripeSub.cancel_at_period_end})
          return NextResponse.json({success:true,plan:targetPlan})
        }
        if (stripeSub.schedule || stripeSub.items.data.length !== 1) {
          return NextResponse.json({ error: 'A subscription change is already pending or requires review' }, { status: 409 })
        }
        const now = Math.floor(Date.now() / 1000)
        const date = preview === true ? now : quote?.date
        if (!Number.isInteger(date) || date > now || date < now - 300) {
          return NextResponse.json({ error: 'Review a current upgrade price before confirming' }, { status: 409 })
        }
        const estimate = await stripe.invoices.createPreview({
          subscription: stripeSub.id,
          subscription_details: { items: [{ id: itemId, price: priceId }], proration_behavior: 'always_invoice', proration_date: date },
        })
        if (preview === true) return NextResponse.json({ quote: { date, ...(wantsMax ? {targetPrice:priceId} : {}), amount: estimate.amount_due, currency: estimate.currency, sourcePrice: stripeSub.items.data[0].price.id } })
        if ((wantsMax && quote.targetPrice !== priceId) || quote.amount !== estimate.amount_due || quote.currency !== estimate.currency || quote.sourcePrice !== stripeSub.items.data[0].price.id) {
          return NextResponse.json({ error: 'The upgrade price has changed. Review the new price before confirming.' }, { status: 409 })
        }
      }
      const updated = await stripe.subscriptions.update(sub.stripe_subscription_id, {
        items: [{ id: itemId, price: priceId }],
        proration_behavior: immediateBusiness ? 'always_invoice' : 'create_prorations',
        ...(immediateBusiness ? { payment_behavior: 'pending_if_incomplete' as const, proration_date: quote.date, expand: ['latest_invoice'] } : {}),
      }, ...(immediateBusiness ? [{ idempotencyKey: `amida-upgrade-${stripeSub.id}-${priceId}-${quote.date}` }] : []))

      if (updated.pending_update) {
        const invoice = updated.latest_invoice
        if (immediateBusiness && invoice && typeof invoice !== 'string' && invoice.hosted_invoice_url) {
          return NextResponse.json({ paymentPending: true, paymentUrl: invoice.hosted_invoice_url })
        }
        return NextResponse.json({ error: 'Your plan change is awaiting payment confirmation' }, { status: 409 })
      }
      const paid = ['active', 'trialing'].includes(updated.status)
      const newPriceId = updated.items.data[0]?.price.id
      await saveSubscription(user.id, {
          plan: paid ? getPlanFromPriceId(newPriceId) : 'free',
          status: storedStripeStatus(updated.status),
          ...subscriptionPeriod(updated),
          cancel_at_period_end: updated.cancel_at_period_end,
          stripe_price_id: newPriceId,
          pending_plan: null,
        })

      if (!paid) {
        return NextResponse.json({ error: 'Payment is not complete. Please resolve your payment before continuing.' }, { status: 409 })
      }
      return NextResponse.json({ success: true, plan: getPlanFromPriceId(newPriceId) })
    }
  } catch (err: unknown) {
    console.error('Change plan error:', err)
    const message = err instanceof Error ? err.message : 'Failed to change plan'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
