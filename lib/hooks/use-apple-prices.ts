'use client'

import { useEffect, useState } from 'react'

export const appleProductIds = [
  'amida_pro_monthly', 'amida_pro_yearly', 'amida_team_monthly', 'amida_team_yearly',
] as const

type ProductId = typeof appleProductIds[number]
type StorePrice = { amount: number; currency: string; display: string }
type ApplePrices = Partial<Record<ProductId, StorePrice>>

export async function fetchApplePrices(): Promise<ApplePrices> {
  const { NativePurchases, PURCHASE_TYPE } = await import('@capgo/native-purchases')
  const { products } = await NativePurchases.getProducts({
    productIdentifiers: [...appleProductIds], productType: PURCHASE_TYPE.SUBS,
  })
  const prices: ApplePrices = {}
  for (const id of appleProductIds) {
    const product = products.find(item => item.identifier === id)
    if (product && Number.isFinite(product.price) && product.price > 0 &&
        product.priceString?.trim() && product.currencyCode?.trim()) {
      prices[id] = { amount: product.price, currency: product.currencyCode, display: product.priceString }
    }
  }
  return prices
}

export function useApplePrices(enabled: boolean) {
  const [prices, setPrices] = useState<ApplePrices | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let current = true
    fetchApplePrices().catch(() => ({})).then(result => { if (current) setPrices(result) })
    return () => { current = false }
  }, [enabled, attempt])
  function retry() {
    setPrices(null)
    setAttempt(value => value + 1)
  }
  return { prices, retry }
}
