'use client'

import { useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

type Pending = { request_id: string; user_id: string | null; email: string; owner_user_id: string | null }

export function SetupRecovery({ refreshKey, onRecovered }: { refreshKey: number; onRecovered: () => void }) {
  const t = useTranslations('admin.setupRecovery')
  const loadError = t('loadError')
  const [requests, setRequests] = useState<Pending[]>([])
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const pendingRef = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/admin/users/setup-recovery', { signal: controller.signal, cache: 'no-store' })
        const data = await response.json()
        if (!response.ok || !Array.isArray(data.requests)) throw new Error('Pending account setup could not be loaded.')
        if (!controller.signal.aborted) { setRequests(data.requests); setError('') }
      } catch {
        if (!controller.signal.aborted) setError(loadError)
      }
    }
    void load()
    return () => controller.abort()
  }, [refreshKey, reload, loadError])

  async function resume(requestId: string) {
    if (pendingRef.current) return
    pendingRef.current = true
    setBusy(requestId)
    setError('')
    try {
      const response = await fetch('/api/admin/users/setup-recovery', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId }),
      })
      const data = await response.json()
      if (!response.ok || data.success !== true) throw new Error('Unconfirmed setup')
      setRequests(rows => rows.filter(row => row.request_id !== requestId))
      onRecovered()
    } catch {
      setError(t('resumeError'))
    } finally { pendingRef.current = false; setBusy(null) }
  }

  if (!requests.length && !error) return null
  return <section aria-label={t('title')} className="rounded-xl border bg-card p-4 space-y-3">
    <div><h3 className="font-medium">{t('title')}</h3>
      <p className="text-sm text-muted-foreground">{t('description')}</p></div>
    {error && <div role="alert" className="text-sm"><p>{error}</p><Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" disabled={!!busy} onClick={() => setReload(value => value + 1)}>{t('check')}</Button></div>}
    {requests.map(row => <div key={row.request_id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
      <div className="min-w-0"><p className="text-sm break-all">{row.email}</p><p className="text-xs text-muted-foreground">{row.owner_user_id ? t('member') : t('account')}</p></div>
      {row.user_id ? <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" disabled={!!busy} onClick={() => void resume(row.request_id)}>{busy === row.request_id ? t('busy') : t('finish')}</Button> : <div className="space-y-2 text-sm"><p>{t('awaitingIdentity')}</p><Button variant="outline" disabled={!!busy} onClick={() => setReload(value => value + 1)}>{t('check')}</Button></div>}
    </div>)}
  </section>
}
