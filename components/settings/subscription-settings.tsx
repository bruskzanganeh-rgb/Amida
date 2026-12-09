'use client'

import { applePurchaseOutcome, purchaseApplePlan, restoreApplePlan } from '@/lib/apple-purchase'

import { PlanStatus } from '@/components/subscription/plan-status'
import { useState, useEffect } from 'react'
import useSWR from 'swr'
import { useSearchParams } from 'next/navigation'
import { useSubscription } from '@/lib/hooks/use-subscription'
import { useCompany } from '@/lib/hooks/use-company'
import { isNative } from '@/lib/capacitor'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  AlertTriangle,
  ArrowDown,
  Check,
  Crown,
  ExternalLink,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useFormatLocale } from '@/lib/hooks/use-format-locale'
import { readJsonSafe } from '@/lib/http'
import { currentBillingProvider } from '@/lib/subscription-provider'
import { useApplePrices } from '@/lib/hooks/use-apple-prices'
import { annualSavings,formatBillingPrice,type BillingPrices } from '@/lib/billing-prices'

async function loadWebPrices(url: string): Promise<BillingPrices> {
  const response = await fetch(url)
  const prices = response.ok ? await readJsonSafe<BillingPrices>(response) : null
  if (!prices) throw new Error('Prices unavailable')
  return prices
}

export function SubscriptionSettings() {
  const t = useTranslations('subscription')
  const tc = useTranslations('common')
  const tToast = useTranslations('toast')
  const formatLocale = useFormatLocale()

  const { subscription, usage, isPro, isTeam, limits, loading, loadError, refresh, syncWithStripe, storageQuota, tierConfig } =
    useSubscription()
  const { isOwner } = useCompany()
  const provider = currentBillingProvider(subscription)
  const isAppleSubscriber = provider === 'apple'
  const [upgrading, setUpgrading] = useState(false)
  const [changingPlan, setChangingPlan] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [reactivating, setReactivating] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [showDowngradeConfirm, setShowDowngradeConfirm] = useState<string | null>(null)
  const [upgradeQuote, setUpgradeQuote] = useState<{ targetPrice?: string; interval: 'monthly' | 'yearly'; date: number; amount: number; currency: string; sourcePrice: string } | null>(null)
  const nativeBilling = isNative() && provider !== 'stripe'
  const appleManagedOnWeb = isAppleSubscriber && !isNative()
  const webOffers = !nativeBilling && !appleManagedOnWeb && (
    (!isPro && Boolean(process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID)) || (isOwner && (!isTeam || provider === 'stripe'))
  )
  const { data: billingPrices, error: priceError, isValidating: loadingPrices, mutate: retryWebPrices } =
    useSWR(webOffers ? '/api/stripe/prices' : null, loadWebPrices, { shouldRetryOnError: false })
  const maxPrice = billingPrices?.['team-max-monthly']
  const maxYearlyPrice = billingPrices?.['team-max-yearly']
  const isMax = Boolean(subscription?.stripe_price_id && [maxPrice?.id,maxYearlyPrice?.id].includes(subscription.stripe_price_id))
  const apple = useApplePrices(nativeBilling)
  function priceFor(plan: 'pro' | 'team', interval: 'monthly' | 'yearly') {
    return nativeBilling ? apple.prices?.[`amida_${plan}_${interval}`] : billingPrices?.[`${plan}-${interval}`]
  }
  function priceText(plan: 'pro' | 'team', interval: 'monthly' | 'yearly') {
    if (nativeBilling) {
      return apple.prices?.[`amida_${plan}_${interval}`]?.display ??
        (apple.prices ? t('priceUnavailable') : tc('loading'))
    }
    const price = billingPrices?.[`${plan}-${interval}`]
    return price ? formatBillingPrice(price, formatLocale) : loadingPrices ? tc('loading') : t('priceUnavailable')
  }
  function discount(plan: 'pro' | 'team') {
    const monthly = priceFor(plan, 'monthly')
    const yearly = priceFor(plan, 'yearly')
    return monthly && yearly ? annualSavings(monthly, yearly) : 0
  }
  const missingApplePrice = nativeBilling && apple.prices && (
    (!isPro && (!priceFor('pro','monthly') || !priceFor('pro','yearly'))) ||
    (isOwner && !isTeam && (!priceFor('team','monthly') || !priceFor('team','yearly')))
  )
  const searchParams = useSearchParams()

  // Sync subscription from Stripe after successful checkout
  useEffect(() => {
    if (searchParams.get('upgrade') === 'success') {
      syncWithStripe()
    }
  }, [searchParams, syncWithStripe])

  async function handleUpgrade(priceId: string, plan: 'pro' | 'team' = 'pro') {
    setUpgrading(true)
    try {
      const res = await fetch('/api/stripe/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priceId, plan }),
      })

      const data = await readJsonSafe<{ url?: string; error?: string }>(res)
      if (res.ok && data?.url) {
        window.location.href = data.url
      } else {
        throw new Error(data?.error || tToast('checkoutError'))
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : tToast('checkoutError'))
      setUpgrading(false)
    }
  }

  async function handleChangePlan(plan: 'pro' | 'team' | 'team-max' | 'team-standard', interval: 'monthly' | 'yearly', quote?: { date: number; amount: number; currency: string; sourcePrice: string }) {
    setChangingPlan(true)
    try {
      const res = await fetch('/api/stripe/change-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, interval, ...(plan !== 'pro' && plan !== 'team-standard' ? quote ? {quote} : {preview:true} : {}) }),
      })

      const data = await readJsonSafe<{ message?: string; error?: string; scheduled?: boolean; quote?: {date:number;amount:number;currency:string;sourcePrice:string;targetPrice?:string}; paymentUrl?:string; paymentPending?:boolean }>(res)
      if (!res.ok) {
        // Surface backend's friendly message when present (e.g. block on
        // team→pro downgrade with extra members).
        throw new Error(data?.error === 'standard_seats_in_use' ? t('standardSeatsInUse') : data?.message || data?.error || 'change_plan_failed')
      }

      if (data?.quote) {
        setUpgradeQuote({ interval, ...data.quote })
        return
      }
      if (data?.paymentPending && data.paymentUrl) {
        window.location.href = data.paymentUrl
        return
      }
      if (data?.scheduled) {
        toast.success(t('downgradeScheduled'))
      } else {
        toast.success(t('changePlanSuccess'))
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('changePlanError'))
    } finally {
      // Stripe may have changed state even when payment or the response failed.
      refresh()
      setChangingPlan(false)
      setShowDowngradeConfirm(null)
    }
  }

  async function handleCancelDowngrade() {
    setChangingPlan(true)
    try {
      const res = await fetch('/api/stripe/cancel-downgrade', { method: 'POST' })
      const data = await readJsonSafe<{ error?: string }>(res)
      if (!res.ok) throw new Error(data?.error)
      toast.success(t('downgradeCancelled'))
      refresh()
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('changePlanError'))
    } finally {
      setChangingPlan(false)
    }
  }

  async function handleReactivate() {
    setReactivating(true)
    try {
      const res = await fetch('/api/stripe/reactivate', { method: 'POST' })
      const data = await readJsonSafe<{ error?: string }>(res)
      if (!res.ok) throw new Error(data?.error)
      toast.success(t('reactivateSuccess'))
      refresh()
    } catch {
      toast.error(t('reactivateError'))
    } finally {
      setReactivating(false)
    }
  }

  async function handleCancel() {
    setCancelling(true)
    try {
      const res = await fetch('/api/stripe/cancel', { method: 'POST' })
      const data = await readJsonSafe<{ error?: string }>(res)
      if (!res.ok) throw new Error(data?.error)
      toast.success(t('cancelSuccess'))
      refresh()
    } catch {
      toast.error(t('cancelError'))
    } finally {
      setCancelling(false)
      setShowCancelConfirm(false)
    }
  }

  /**
   * Apple In-App Purchase handler for native iOS app.
   * Uses @capgo/native-purchases (thin StoreKit 2 wrapper).
   */
  async function handleAppleIAP(productId: string) {
    setUpgrading(true)
    try {
      await purchaseApplePlan(productId)

      toast.success(t('upgradeSuccess'))
      refresh()
    } catch (err: unknown) {
      const outcome = applePurchaseOutcome(err)
      if (outcome === 'cancelled') return
      if (outcome === 'pending') {
        toast.info(t('appleApprovalPending'))
        return
      }
      toast.error(err instanceof Error ? err.message : tToast('checkoutError'))
    } finally {
      setUpgrading(false)
    }
  }

  async function handleRestorePurchases() {
    setRestoring(true)
    try {
      await restoreApplePlan()
      toast.success(t('restoreSuccess'))
      refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('restoreError'))
    } finally {
      setRestoring(false)
    }
  }

  if (loadError) return <PlanStatus error retry={refresh} />

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    )
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  }

  return (
    <div className="space-y-6">
      {/* Current plan */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">{t('yourPlan')}</CardTitle>
            <Badge variant={isPro ? 'default' : 'secondary'} className="text-xs">
              {isTeam ? (
                <>
                  <Users className="h-3 w-3 mr-1" />
                  {isMax ? 'Business Max' : t('team')}
                </>
              ) : isPro ? (
                <>
                  <Crown className="h-3 w-3 mr-1" />
                  {t('pro')}
                </>
              ) : (
                t('free')
              )}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {isPro ? (
            <div>
              <p className="text-sm text-muted-foreground mb-2">{isTeam ? t('teamAccess') : t('unlimitedAccess')}</p>
              {subscription?.current_period_end && !subscription.pending_plan && !subscription.cancel_at_period_end && (
                <p className="text-xs text-muted-foreground">
                  {t('renewsAt', { date: new Date(subscription.current_period_end).toLocaleDateString(formatLocale) })}
                </p>
              )}
              {storageQuota && (
                <div className="mt-3 space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <HardDrive className="h-3 w-3" />
                      {t('storage')}
                    </span>
                    <span>
                      {t('storageUsed', {
                        used: formatBytes(storageQuota.usedBytes),
                        limit: formatBytes(storageQuota.limitBytes),
                      })}
                    </span>
                  </div>
                  <div className="w-full bg-secondary rounded-full h-1.5">
                    <div
                      className={`rounded-full h-1.5 transition-all ${storageQuota.usedBytes >= storageQuota.limitBytes ? 'bg-red-500' : 'bg-primary'}`}
                      style={{ width: `${Math.min((storageQuota.usedBytes / storageQuota.limitBytes) * 100, 100)}%` }}
                    />
                  </div>
                </div>
              )}
              {subscription?.cancel_at_period_end && (
                <div className="mt-2">
                  <p className="text-xs text-amber-600 dark:text-amber-400">{subscription.current_period_end ? t('cancelledUntilDate', { date: new Date(subscription.current_period_end).toLocaleDateString(formatLocale, { dateStyle: 'long' }) }) : t('cancelledActiveUntil')}</p>
                  {isAppleSubscriber ? (
                    <Button
                      onClick={() => window.open('https://apps.apple.com/account/subscriptions', '_blank')}
                      size="sm"
                      className="mt-2"
                    >
                      <ExternalLink className="h-3 w-3 mr-2" />
                      {t('manageInAppStore')}
                    </Button>
                  ) : (
                    <Button onClick={handleReactivate} size="sm" className="mt-2" disabled={reactivating}>
                      {reactivating ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : null}
                      {t('reactivate')}
                    </Button>
                  )}
                </div>
              )}
              {!subscription?.cancel_at_period_end && (
                <div className="mt-4 pt-4 border-t">
                  {isAppleSubscriber ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground"
                      onClick={() => window.open('https://apps.apple.com/account/subscriptions', '_blank')}
                    >
                      <ExternalLink className="h-3 w-3 mr-2" />
                      {t('manageInAppStore')}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => setShowCancelConfirm(true)}
                      disabled={cancelling}
                    >
                      {cancelling ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : null}
                      {t('cancelSubscription')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <p className="text-sm text-muted-foreground mb-3">{t('usageThisMonth')}</p>
              <div className="space-y-2">
                <div className="flex justify-between text-sm">
                  <span>{t('invoicesUsage')}</span>
                  <span className={usage && usage.invoice_count >= limits.invoices ? 'text-red-500 font-medium' : ''}>
                    {usage?.invoice_count || 0} / {limits.invoices}
                  </span>
                </div>
                <div className="w-full bg-secondary rounded-full h-1.5">
                  <div
                    className="bg-primary rounded-full h-1.5 transition-all"
                    style={{ width: `${Math.min(((usage?.invoice_count || 0) / limits.invoices) * 100, 100)}%` }}
                  />
                </div>
                <div className="flex justify-between text-sm mt-3">
                  <span>{t('receiptScans')}</span>
                  <span
                    className={
                      usage && usage.receipt_scan_count >= limits.receiptScans ? 'text-red-500 font-medium' : ''
                    }
                  >
                    {usage?.receipt_scan_count || 0} / {limits.receiptScans}
                  </span>
                </div>
                <div className="w-full bg-secondary rounded-full h-1.5">
                  <div
                    className="bg-primary rounded-full h-1.5 transition-all"
                    style={{
                      width: `${Math.min(((usage?.receipt_scan_count || 0) / limits.receiptScans) * 100, 100)}%`,
                    }}
                  />
                </div>
                {storageQuota && (
                  <>
                    <div className="flex justify-between text-sm mt-3">
                      <span className="flex items-center gap-1.5">
                        <HardDrive className="h-3.5 w-3.5" />
                        {t('storage')}
                      </span>
                      <span
                        className={storageQuota.usedBytes >= storageQuota.limitBytes ? 'text-red-500 font-medium' : ''}
                      >
                        {t('storageUsed', {
                          used: formatBytes(storageQuota.usedBytes),
                          limit: formatBytes(storageQuota.limitBytes),
                        })}
                      </span>
                    </div>
                    <div className="w-full bg-secondary rounded-full h-1.5">
                      <div
                        className={`rounded-full h-1.5 transition-all ${storageQuota.usedBytes >= storageQuota.limitBytes ? 'bg-red-500' : 'bg-primary'}`}
                        style={{ width: `${Math.min((storageQuota.usedBytes / storageQuota.limitBytes) * 100, 100)}%` }}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payment status warnings */}
      {subscription?.status === 'past_due' && (
        <Card className="border-amber-500 bg-amber-50 dark:bg-amber-950/20">
          <CardContent className="pt-6">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t('pastDueWarning')}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {subscription?.status === 'canceled' && (
        <Card className="border-muted">
          <CardContent className="pt-6">
            <div className="flex items-start gap-3">
              <Info className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-sm text-muted-foreground">{t('canceledInfo')}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Upgrade options */}
      <ConfirmDialog
        open={showCancelConfirm}
        onOpenChange={setShowCancelConfirm}
        title={t('cancelConfirmTitle')}
        description={t('cancelConfirmDesc')}
        confirmLabel={t('cancelSubscription')}
        cancelLabel={tc('cancel')}
        variant="destructive"
        onConfirm={handleCancel}
      />

      {appleManagedOnWeb && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t('appleManagesPlanChanges')}</p>
          {!isPro && <Button variant="outline" asChild><a href="https://apps.apple.com/account/subscriptions">{t('manageInAppStore')}</a></Button>}
        </div>
      )}
      {webOffers && priceError && !billingPrices && (
        <Button variant="outline" size="sm" disabled={loadingPrices} onClick={() => void retryWebPrices()}>
          {t('retryWebPrices')}
        </Button>
      )}
      {missingApplePrice && <Button variant="outline" size="sm" onClick={apple.retry}>{t('retryPrices')}</Button>}
      {/* Pro upgrade cards (shown when not Pro) */}
      {!appleManagedOnWeb && !isPro && (nativeBilling || process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID) && (
        <div className="grid md:grid-cols-2 gap-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t('proMonthly')}</CardTitle>
              <CardDescription>
                <span className="text-2xl font-bold text-foreground">{priceText('pro','monthly')}</span>
                <span className="text-muted-foreground"> {t('perMonth')}</span>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 mb-4">
                {(tierConfig?.pro.features ?? []).map((key) => (
                  <li key={key} className="flex items-center gap-2 text-sm">
                    <Check className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                    {t(key)}
                  </li>
                ))}
              </ul>
              <Button
                onClick={() =>
                  nativeBilling
                    ? handleAppleIAP('amida_pro_monthly')
                    : handleUpgrade(process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID || '', 'pro')
                }
                disabled={upgrading || !priceFor('pro','monthly')}
                className="w-full"
                variant="outline"
              >
                {upgrading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                {t('upgrade')}
              </Button>
            </CardContent>
          </Card>

          <Card className="border-primary">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">{t('proYearly')}</CardTitle>
                {discount('pro')>0 && <Badge className="text-[10px]">{t('savePercent',{percent:discount('pro')})}</Badge>}
              </div>
              <CardDescription>
                <span className="text-2xl font-bold text-foreground">{priceText('pro','yearly')}</span>
                <span className="text-muted-foreground"> {t('perYear')}</span>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 mb-4">
                {(tierConfig?.pro.features ?? []).map((key) => (
                  <li key={key} className="flex items-center gap-2 text-sm">
                    <Check className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                    {t(key)}
                  </li>
                ))}
              </ul>
              <Button
                onClick={() =>
                  nativeBilling
                    ? handleAppleIAP('amida_pro_yearly')
                    : handleUpgrade(process.env.NEXT_PUBLIC_STRIPE_PRO_YEARLY_PRICE_ID || '', 'pro')
                }
                disabled={upgrading || !priceFor('pro','yearly')}
                className="w-full"
              >
                {upgrading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                {t('upgrade')}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Team upgrade cards (shown to owners who are not on Team plan) */}
      {!appleManagedOnWeb && isOwner && !isTeam && (
        <div>
          <h3 className="text-sm font-medium text-muted-foreground mb-3">{t('teamPlanTitle')}</h3>
          <div className="grid md:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <Users className="h-4 w-4" />
                  {t('teamMonthly')}
                </CardTitle>
                <CardDescription>
                  <span className="text-2xl font-bold text-foreground">{priceText('team','monthly')}</span>
                  <span className="text-muted-foreground"> {t('perMonth')}</span>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 mb-4">
                  {(tierConfig?.team.features ?? []).map((key) => (
                    <li key={key} className="flex items-center gap-2 text-sm">
                      <Check className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                      {t(key)}
                    </li>
                  ))}
                </ul>
                <Button
                  onClick={() =>
                    nativeBilling
                      ? handleAppleIAP('amida_team_monthly')
                      : provider === 'stripe'
                        ? handleChangePlan('team', 'monthly')
                        : handleUpgrade(process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID || '', 'team')
                  }
                  disabled={upgrading || changingPlan || !priceFor('team','monthly')}
                  className="w-full"
                  variant="outline"
                >
                  {upgrading || changingPlan ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  {isPro ? t('upgradeToTeam') : t('upgrade')}
                </Button>
              </CardContent>
            </Card>

            <Card className="border-primary">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Users className="h-4 w-4" />
                    {t('teamYearly')}
                  </CardTitle>
                  {discount('team')>0 && <Badge className="text-[10px]">{t('savePercent',{percent:discount('team')})}</Badge>}
                </div>
                <CardDescription>
                  <span className="text-2xl font-bold text-foreground">{priceText('team','yearly')}</span>
                  <span className="text-muted-foreground"> {t('perYear')}</span>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 mb-4">
                  {(tierConfig?.team.features ?? []).map((key) => (
                    <li key={key} className="flex items-center gap-2 text-sm">
                      <Check className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                      {t(key)}
                    </li>
                  ))}
                </ul>
                <Button
                  onClick={() =>
                    nativeBilling
                      ? handleAppleIAP('amida_team_yearly')
                      : provider === 'stripe'
                        ? handleChangePlan('team', 'yearly')
                        : handleUpgrade(process.env.NEXT_PUBLIC_STRIPE_TEAM_YEARLY_PRICE_ID || '', 'team')
                  }
                  disabled={upgrading || changingPlan || !priceFor('team','yearly')}
                  className="w-full"
                >
                  {upgrading || changingPlan ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  {isPro ? t('upgradeToTeam') : t('upgrade')}
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Restore Purchases + Terms (native app only) */}
      {isNative() && (
        <div className="flex items-center justify-between">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={handleRestorePurchases}
            disabled={restoring}
          >
            {restoring ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : <RefreshCw className="h-3 w-3 mr-2" />}
            Restore Purchases
          </Button>
          <div className="flex gap-3 text-xs text-muted-foreground">
            <Link href="/terms" className="underline hover:text-foreground">
              Terms
            </Link>
            <Link href="/privacy" className="underline hover:text-foreground">
              Privacy
            </Link>
          </div>
        </div>
      )}

      {isTeam && isOwner && provider === 'stripe' && !isNative() && maxPrice && !isMax && !subscription?.pending_plan && (
        <Card>
          <CardHeader>
            <CardTitle>Business Max</CardTitle>
            <CardDescription>{t('maxMonthlySeats', {amount: formatBillingPrice(maxPrice, formatLocale)})}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              <Button disabled={changingPlan} onClick={() => handleChangePlan('team-max', 'monthly')}>{t('reviewMaxUpgrade')} · {t('perMonth')}</Button>
              {maxYearlyPrice && <Button variant="outline" disabled={changingPlan} onClick={() => handleChangePlan('team-max', 'yearly')}>{formatBillingPrice(maxYearlyPrice, formatLocale)} {t('perYear')}</Button>}
            </div>
          </CardContent>
        </Card>
      )}

      {isMax && isOwner && provider === 'stripe' && !isNative() && !subscription?.pending_plan && (
        <Card>
          <CardHeader>
            <CardTitle>{t('switchToStandard')}</CardTitle>
            <CardDescription>{t('standardRenewalTerms', {amount:priceText('team','monthly')})}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" disabled={changingPlan || !priceFor('team','monthly')} onClick={() => setShowDowngradeConfirm('standard')}>
              {t('switchToStandard')}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Downgrade to Pro (shown to Team users, Stripe only — Apple manages downgrades in iOS Settings) */}
      {isTeam && !subscription?.pending_plan && !isAppleSubscriber && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <ArrowDown className="h-4 w-4" />
              {t('downgradeToPro')}
            </CardTitle>
            <CardDescription>{t('downgradeToProDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowDowngradeConfirm('monthly')}
                disabled={changingPlan}
              >
                {changingPlan ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : null}
                Pro {t('perMonth')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowDowngradeConfirm('yearly')}
                disabled={changingPlan}
              >
                {changingPlan ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : null}
                Pro {t('perYear')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pending downgrade notice */}
      {subscription?.pending_plan && (
        <Card className="border-amber-200 bg-amber-50/50 dark:bg-amber-950/20">
          <CardContent className="pt-6">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Info className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <p className="text-sm text-amber-800 dark:text-amber-300">{subscription.pending_plan === 'team-standard-preparing' ? t('standardPreparing') :
                subscription.pending_plan === 'team-standard' ? t('standardScheduled', {date:new Date(subscription.current_period_end!).toLocaleDateString(formatLocale,{dateStyle:'long'})}) :
                subscription.current_period_end ? t('pendingDowngradeDate', { date: new Date(subscription.current_period_end).toLocaleDateString(formatLocale, { dateStyle: 'long' }) }) : t('pendingDowngradeNotice')}</p>
              </div>
              <Button variant="outline" size="sm" onClick={subscription.pending_plan === 'team-standard-preparing' ? () => handleChangePlan('team-standard','monthly') : handleCancelDowngrade} disabled={changingPlan}>
                {changingPlan ? <Loader2 className="h-3 w-3 animate-spin mr-2" /> : null}
                {subscription.pending_plan === 'team-standard-preparing' ? tc('retry') : subscription.pending_plan === 'team-standard' ? t('keepMax') : t('keepBusiness')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={!!upgradeQuote}
        onOpenChange={open => { if (!open) setUpgradeQuote(null) }}
        title={upgradeQuote?.targetPrice ? 'Business Max' : upgradeQuote ? t(upgradeQuote.interval === 'yearly' ? 'teamYearly' : 'teamMonthly') : t('upgradePaymentTitle')}
        description={upgradeQuote?.targetPrice && maxPrice ? t(upgradeQuote.interval==='yearly' ? 'confirmMaxYearlyUpgrade' : 'confirmMaxUpgrade', {amount: formatBillingPrice(upgradeQuote,formatLocale), monthly: formatBillingPrice((upgradeQuote.interval==='yearly' ? maxYearlyPrice : maxPrice) ?? maxPrice,formatLocale)}) : upgradeQuote ? t('upgradePaymentDescription', { amount: formatBillingPrice(upgradeQuote,formatLocale) }) : ''}
        confirmLabel={t('upgradePaymentConfirm')}
        onConfirm={() => { if (upgradeQuote) void handleChangePlan(upgradeQuote.targetPrice ? 'team-max' : 'team', upgradeQuote.interval, upgradeQuote) }}
      />
      <ConfirmDialog
        open={!!showDowngradeConfirm}
        onOpenChange={(open) => {
          if (!open) setShowDowngradeConfirm(null)
        }}
        title={showDowngradeConfirm === 'standard' ? t('switchToStandard') : t('downgradeConfirmTitle')}
        description={showDowngradeConfirm === 'standard' ? t('standardRenewalTerms',{amount:priceText('team','monthly')}) : t('downgradeConfirmDesc')}
        confirmLabel={t('downgrade')}
        onConfirm={() => {
          if (showDowngradeConfirm === 'standard') void handleChangePlan('team-standard','monthly')
          else if (showDowngradeConfirm) void handleChangePlan('pro', showDowngradeConfirm as 'monthly' | 'yearly')
        }}
      />
    </div>
  )
}
