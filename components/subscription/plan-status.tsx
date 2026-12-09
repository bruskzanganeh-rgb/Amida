'use client'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

export function PlanStatus({ error, retry }: { error: boolean; retry: () => void }) {
  const t = useTranslations('subscription')
  return (
    <div role={error ? 'alert' : 'status'} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
      <p className="text-muted-foreground">{t(error ? 'planLoadFailed' : 'planLoading')}</p>
      {error && <Button variant="outline" size="sm" onClick={retry}>{t('retryPlan')}</Button>}
    </div>
  )
}
