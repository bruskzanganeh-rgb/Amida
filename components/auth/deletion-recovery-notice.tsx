'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { readJsonSafe } from '@/lib/http'

/** Checks only receipts already saved in this tab. Never starts account deletion. */
export function DeletionRecoveryNotice() {
  const t = useTranslations('auth')
  const [state, setState] = useState<'hidden' | 'checking' | 'complete' | 'pending'>('hidden')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    async function check() {
      let receipts: { key: string; token: string }[]
      try {
        receipts = Object.keys(sessionStorage).filter(key => key.startsWith('amida-deletion-receipt:'))
          .map(key => ({ key, token: sessionStorage.getItem(key) || '' }))
          .filter(item => /^[0-9a-f]{64}$/.test(item.token))
      } catch { return }
      if (!receipts.length) return
      setState('checking')
      let allComplete = true
      for (const receipt of receipts) {
        try {
          const response = await fetch('/api/account/deletion-receipt', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: receipt.token }),
          })
          const result = await readJsonSafe<{ completed?: unknown }>(response)
          if (!active) return
          if (response.ok && result?.completed === true) sessionStorage.removeItem(receipt.key)
          else allComplete = false
        } catch { allComplete = false }
      }
      if (active) setState(allComplete ? 'complete' : 'pending')
    }
    void check()
    return () => { active = false }
  }, [attempt])
  if (state === 'hidden') return null
  return (
    <div role="status" className="mb-4 rounded-lg border border-[#345270] bg-[#15304f] p-4 text-sm leading-relaxed text-slate-100">
      <p className="font-medium">{t(state === 'complete' ? 'deletionConfirmed' : state === 'checking' ? 'deletionChecking' : 'deletionUnconfirmed')}</p>
      {state === 'pending' && <>
        <p className="mt-2 text-slate-300">{t('deletionRecoveryHelp')}</p>
        <Button type="button" variant="outline" className="mt-3 min-h-11" onClick={() => setAttempt(value => value + 1)}>{t('deletionCheckAgain')}</Button>
      </>}
    </div>
  )
}
