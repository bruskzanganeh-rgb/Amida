'use client'

import { formatBillingPrice } from '@/lib/billing-prices'
import useSWR from 'swr'
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import type { CompanyMember } from '@/lib/hooks/use-company'

export function OwnerHandover({ companyId, userId, owner, members, emptyState }: {
  companyId: string; userId: string; owner: boolean; members: CompanyMember[]; emptyState?: React.ReactNode
}) {
  const t = useTranslations('team.handover')
  const locale = useLocale()
  const db = createClient()
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const {data: offer, error, mutate} = useSWR(['owner-handover', companyId, userId], async () => {
    const {data, error} = await db.from('business_owner_offers').select('id,successor_id,renewal_at,accepted_at,payment_confirmed_at')
      .eq('company_id',companyId).maybeSingle()
    if (error) throw error
    return data
  }, {refreshInterval: data => data?.payment_confirmed_at ? 15000 : 0})
  const restartPath = offer?.payment_confirmed_at && offer.successor_id===userId
    ? '/api/company/owner-restart?offer='+encodeURIComponent(offer.id) : null
  const {data:quote,error:quoteError,mutate:retryQuote}=useSWR(restartPath,async (path:string)=>{
    const response=await fetch(path,{cache:'no-store'})
    if (!response.ok) throw new Error('Review unavailable')
    return response.json() as Promise<{amount:number;currency:string;interval:string} | null>
  },{refreshInterval:15000})
  async function restart() {
    if (!restartPath) return
    setBusy(true);setFailed(false)
    try {
      const response=await fetch(restartPath,{method:'POST'})
      const checkout=await response.json()
      if (!response.ok || !checkout?.url) throw new Error('Checkout unavailable')
      window.location.assign(checkout.url)
    } catch {setFailed(true);setBusy(false)}
  }
  const eligible = members.filter(m => !m.removed_at && m.role === 'member')
  const name = (m: CompanyMember) => m.full_name || m.email || m.user_id
  async function act(accept?: boolean) {
    setFailed(false)
    setBusy(true)
    try {
      const result = offer && accept !== undefined
        ? await db.rpc('respond_business_owner_offer',{p_offer:offer.id,p_accept:accept})
        : await db.rpc('nominate_business_owner',{p_company:companyId,p_successor:selected})
      if (result.error) throw result.error
      await mutate()
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  async function confirmPayment() {
    setBusy(true)
    setFailed(false)
    try {
      const response = await fetch('/api/company/owner-payment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({offer:offer?.id})})
      const data = await response.json()
      if (!response.ok || !data.url) throw new Error('Checkout unavailable')
      window.location.assign(data.url)
    } catch { setFailed(true); setBusy(false) }
  }
  if (emptyState && !offer && !error) return offer === undefined ? null : emptyState
  if (!owner && !offer && !error) return null
  const successor = eligible.find(member => member.user_id === offer?.successor_id)
  const nameOfSuccessor = successor ? name(successor) : t('member')
  const renewalDate = offer ? new Intl.DateTimeFormat(locale,{dateStyle:'long',timeZone:'UTC'}).format(new Date(offer.renewal_at)) : ''
  return <section className="rounded-lg border bg-card p-4">
    <h3 className="font-medium">{t('title')}</h3>
    {error ? <Button variant="outline" onClick={()=>void mutate()}>{t('retry')}</Button> : quote ? <>
      <p className="my-2 text-sm">{t(quote.interval==='year' ? 'restartYear' : 'restartMonth',{price:formatBillingPrice(quote,locale), date:new Intl.DateTimeFormat(locale,{dateStyle:'long'}).format(new Date())})}</p>
      <Button disabled={busy} onClick={()=>void restart()}>{t('restartPay')}</Button>
    </> : quoteError ? <Button variant="outline" onClick={()=>void retryQuote()}>{t('retry')}</Button> : offer ? <>
      <p className="my-2 max-w-prose break-words text-sm">{owner
        ? t('offer',{name: nameOfSuccessor, date: renewalDate})
        : t('yourOffer',{date:renewalDate})}</p>
      {offer.accepted_at && <p className="my-2 text-sm">{offer.payment_confirmed_at ? t('confirmed') : t('pending')}</p>}
      <div className="flex flex-wrap gap-2">
        {!owner && offer.accepted_at && !offer.payment_confirmed_at && <Button disabled={busy} onClick={()=>void confirmPayment()}>{t('pay')}</Button>}
        {!owner && !offer.accepted_at && <Button disabled={busy} onClick={()=>void act(true)}>{t('accept')}</Button>}
        <Button variant="outline" disabled={busy} onClick={()=>void act(false)}>{t(owner ? 'withdraw' : 'decline')}</Button>
      </div>
    </> : owner && eligible.length > 0 && offer === null ? <div className="mt-2 flex flex-wrap items-center gap-2">
      <select aria-label={t('choose')} className="min-h-11 max-w-full rounded-md border bg-background px-3" value={selected} onChange={e=>setSelected(e.target.value)}>
        <option value="">{t('choose')}</option>{eligible.map(m=><option key={m.id} value={m.user_id}>{name(m)}</option>)}
      </select>
      <Button variant="outline" disabled={!selected || busy} onClick={()=>void act()}>{t('nominate')}</Button>
    </div> : null}
    {failed && <p role="alert" className="mt-2 text-sm">{t('failed')}</p>}
  </section>
}
