import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useApplePrices } from '@/lib/hooks/use-apple-prices'

const getProducts = vi.hoisted(() => vi.fn())
vi.mock('@capgo/native-purchases', () => ({
  NativePurchases: { getProducts }, PURCHASE_TYPE: { SUBS: 'subs' },
}))

afterEach(() => {
  cleanup()
  getProducts.mockReset()
})

const monthly = { identifier: 'amida_pro_monthly', price: 49, priceString: '49,00 kr', currencyCode: 'SEK' }

it('retains the storefront display price and excludes unavailable or incomplete offers', async () => {
  getProducts.mockResolvedValue({ products: [
    monthly,
    { ...monthly, identifier: 'amida_pro_yearly', price: 0 },
    { ...monthly, identifier: 'amida_team_monthly', currencyCode: '' },
    { ...monthly, identifier: 'amida_team_yearly', priceString: ' ' },
  ] })
  const { result } = renderHook(() => useApplePrices(true))
  await waitFor(() => expect(result.current.prices).toEqual({
    amida_pro_monthly: { amount: 49, currency: 'SEK', display: '49,00 kr' },
  }))
  expect(getProducts).toHaveBeenCalledWith({
    productIdentifiers: ['amida_pro_monthly', 'amida_pro_yearly', 'amida_team_monthly', 'amida_team_yearly'],
    productType: 'subs',
  })
})

it('recovers the product after an unavailable store without inventing a price', async () => {
  getProducts.mockRejectedValueOnce(new Error('Store unavailable')).mockResolvedValueOnce({ products: [monthly] })
  const { result } = renderHook(() => useApplePrices(true))
  await waitFor(() => expect(result.current.prices).toEqual({}))
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.prices?.amida_pro_monthly?.display).toBe('49,00 kr'))
})

it('skips the native store for web billing', () => {
  renderHook(() => useApplePrices(false))
  expect(getProducts).not.toHaveBeenCalled()
})
