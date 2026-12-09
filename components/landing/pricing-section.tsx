'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Check } from 'lucide-react'
import { readJsonSafe } from '@/lib/http'
import { formatBillingPrice, annualSavings, type BillingPrices } from '@/lib/billing-prices'

type TierData = { priceMonthly: number; priceYearly: number; features: string[] }
type TierConfig = { free: TierData; pro: TierData; team: TierData }

const DEFAULT_TIERS: TierConfig = {
  free: { priceMonthly: 0, priceYearly: 0, features: ['unlimitedGigs', 'basicInvoicing', 'calendarView'] },
  pro: { priceMonthly: 9.99, priceYearly: 71.88, features: ['unlimitedInvoices', 'unlimitedScans', 'noBranding'] },
  team: { priceMonthly: 19.99, priceYearly: 143.88, features: ['everythingInPro', 'inviteMembers', 'sharedCalendar'] },
}

const featureLabels: Record<string, string> = {
  unlimitedGigs: 'Unlimited gigs',
  basicInvoicing: 'Basic invoicing',
  calendarView: 'Calendar view',
  unlimitedInvoices: 'Unlimited invoices',
  unlimitedScans: 'Unlimited receipt scanning',
  noBranding: 'No branding on invoices',
  everythingInPro: 'Everything in Pro',
  inviteMembers: 'Invite company members',
  sharedCalendar: 'Shared invoice numbering, receipts & clients',
}

export function PricingSection() {
  const [tiers, setTiers] = useState<TierConfig>(DEFAULT_TIERS)
  const [billingPrices,setBillingPrices]=useState<BillingPrices|null>(null)
  const [priceRequest, setPriceRequest] = useState(0)
  const [priceFailed, setPriceFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/stripe/prices', { signal: controller.signal })
        const prices = response.ok ? await readJsonSafe<BillingPrices>(response) : null
        if (!prices) throw new Error('Prices unavailable')
        if (!controller.signal.aborted) setBillingPrices(prices)
      } catch {
        if (!controller.signal.aborted) setPriceFailed(true)
      }
    }
    void load()
    return () => controller.abort()
  }, [priceRequest])
  const [billing, setBilling] = useState<'monthly' | 'yearly'>('monthly')

  useEffect(() => {
    fetch('/api/config/tiers')
      .then((r) => (r.ok ? readJsonSafe<Partial<Record<keyof TierConfig, Partial<TierData>>>>(r) : null))
      .then((data) => {
        if (data)
          setTiers({
            free: {
              priceMonthly: data.free?.priceMonthly ?? 0,
              priceYearly: data.free?.priceYearly ?? 0,
              features: data.free?.features ?? DEFAULT_TIERS.free.features,
            },
            pro: {
              priceMonthly: data.pro?.priceMonthly ?? 9.99,
              priceYearly: data.pro?.priceYearly ?? 71.88,
              features: data.pro?.features ?? DEFAULT_TIERS.pro.features,
            },
            team: {
              priceMonthly: data.team?.priceMonthly ?? 19.99,
              priceYearly: data.team?.priceYearly ?? 143.88,
              features: data.team?.features ?? DEFAULT_TIERS.team.features,
            },
          })
      })
      .catch(() => {})
  }, [])

  function annualText(plan:'pro'|'team'|'team-max') {
    if (billing!=='yearly'||!billingPrices) return '\u00a0'
    const month=billingPrices[`${plan}-monthly`],year=billingPrices[`${plan}-yearly`]
    if (!month || !year) return 'Price unavailable'
    const saved=annualSavings(month,year)
    return `Billed annually (${formatBillingPrice(year,'en')}/yr)${saved>0?` · Save ${saved}%`:''}`
  }

  return <div className="public-pricing">
    <div className="public-billing-toggle" role="group" aria-label="Billing interval">
      <button type="button" aria-pressed={billing==='monthly'} onClick={()=>setBilling('monthly')}>Monthly</button>
      <button type="button" aria-pressed={billing==='yearly'} onClick={()=>setBilling('yearly')}>Yearly</button>
    </div>
    <div role="status" className="public-price-status">
      {priceFailed && <>Paid plan prices are temporarily unavailable.{' '}
        <button type="button" onClick={() => { setPriceFailed(false); setPriceRequest(value => value + 1) }}>Try again</button>
      </>}
    </div>
    <div className={`public-price-grid ${billingPrices?.['team-max-monthly'] && billingPrices?.['team-max-yearly'] ? 'public-price-grid-four' : ''}`}>
      {(['free','pro','team', ...(billingPrices?.['team-max-monthly'] && billingPrices?.['team-max-yearly'] ? ['team-max'] : [])] as ('free'|'pro'|'team'|'team-max')[]).map(plan=>{
        const name=plan==='team-max'?'Business Max':plan==='team'?'Business Standard':plan==='pro'?'Pro':'Free'
        const price=plan==='free' ? null : billingPrices?.[`${plan}-${billing}`]
        const features=plan==='team-max'? tiers.team.features:tiers[plan].features
        return <article className={`public-price-card ${plan==='pro'?'public-price-featured':''}`} key={plan}>
          <div className="public-price-heading"><h3>{name}</h3>{plan==='pro'&&<span className="public-price-badge">RECOMMENDED</span>}</div>
          <p className="public-price-intro">{plan==='free'?'Start with the essentials.':plan==='pro'?'For your everyday music business.':plan==='team-max'?'For ensembles of up to 10 people.':'For two people working together.'}</p>
          <div className="public-price-amount">{plan === 'free' || price ? <>
            <strong>{plan === 'free' ? '0' : formatBillingPrice(price!, 'en', billing === 'yearly' ? 12 : 1)}</strong><span>/mo</span>
          </> : <span>{priceFailed ? 'Price unavailable' : 'Loading price…'}</span>}</div>
          <p className="public-price-note">{plan==='free'?'Free forever':annualText(plan)}</p>
          <div className="public-price-features">{features.map(key=><div key={key}><Check size={15}/><span>{featureLabels[key]||key}</span></div>)}</div>
          {plan==='team-max' && <p className="public-price-note">Start with Business Standard and upgrade in plan settings.</p>}
          <Link href="/signup" className={`landing-button ${plan==='pro'?'':'public-price-secondary'}`}>{plan==='pro'?'Start free trial':'Get started'}</Link>
        </article>
      })}
    </div>
  </div>
}
