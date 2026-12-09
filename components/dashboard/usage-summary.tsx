'use client'

import { PlanStatus } from '@/components/subscription/plan-status'
import { useTranslations } from 'next-intl'
import { useSubscription } from '@/lib/hooks/use-subscription'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'

function UsageBar({ label, current, limit, unit }: { label: string; current: number; limit: number; unit?: string }) {
  const ratio = limit > 0 ? Math.min(current / limit, 1) : 0
  const color = ratio >= 0.9 ? 'bg-red-500' : ratio >= 0.6 ? 'bg-amber-500' : 'bg-primary'

  return (
    <div className="flex-1 min-w-0">
      <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between mb-1">
        <span className="text-[11px] text-muted-foreground">{label}</span>
        <span className="text-[11px] font-medium tabular-nums shrink-0">
          {unit ? `${current} ${unit}` : current}/{unit ? `${limit} ${unit}` : Number.isFinite(limit) ? limit : '∞'}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
    </div>
  )
}

export function UsageSummary() {
  const { plan, usage, limits, storageQuota, loading, loadError, refresh } = useSubscription()
  const t = useTranslations('subscription')

  if (loading || loadError) return <PlanStatus error={loadError} retry={refresh} />
  if (plan !== 'free') return null

  const storageMb = storageQuota ? Math.round(storageQuota.usedBytes / (1024 * 1024)) : 0
  const storageLimitMb = storageQuota ? Math.round(storageQuota.limitBytes / (1024 * 1024)) : 50

  const invoiceLimit = limits.invoices
  const scanLimit = limits.receiptScans

  const invoiceRatio = invoiceLimit > 0 ? (usage?.invoice_count || 0) / invoiceLimit : 0
  const scanRatio = scanLimit > 0 ? (usage?.receipt_scan_count || 0) / scanLimit : 0
  const storageRatio = storageLimitMb > 0 ? storageMb / storageLimitMb : 0
  const maxRatio = Math.max(invoiceRatio, scanRatio, storageRatio)

  return (
    <Link
      href="/settings?tab=subscription"
      className="group block rounded-lg border bg-card px-4 py-3 transition-colors hover:bg-accent"
    >
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-xs font-medium text-foreground">{t('usageSummaryTitle')}</span>
        <span className="text-[11px] text-muted-foreground flex items-center gap-1 group-hover:text-foreground transition-colors">
          {t('upgradeToPro')}
          <ArrowRight className="h-3 w-3" />
        </span>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <UsageBar label={t('invoicesUsage')} current={usage?.invoice_count || 0} limit={invoiceLimit} />
        <UsageBar label={t('receiptScans')} current={usage?.receipt_scan_count || 0} limit={scanLimit} />
        <UsageBar label={t('storage')} current={storageMb} limit={storageLimitMb} unit="MB" />
      </div>
      {maxRatio >= 0.8 && <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-2">{t('usageNudge80')}</p>}
    </Link>
  )
}
