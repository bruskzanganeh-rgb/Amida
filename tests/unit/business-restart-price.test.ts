import { expect, it } from 'vitest'
import { businessRestartPrice } from '@/lib/stripe-prices'

const prices = {
  STRIPE_TEAM_MONTHLY_PRICE_ID: 'standard-month',
  STRIPE_TEAM_YEARLY_PRICE_ID: 'standard-year',
  STRIPE_TEAM_MAX_MONTHLY_PRICE_ID: 'max-month',
  STRIPE_TEAM_LEGACY_PRICE_IDS: 'old-standard',
}

it('keeps Max on its monthly price at restart', () => {
  expect(businessRestartPrice('max-month', 'month', prices)).toBe('max-month')
  expect(businessRestartPrice('max-month', 'year', prices)).toBeNull()
})

it('keeps annual Max for annual restart when configured', () => {
  const next={...prices,STRIPE_TEAM_MAX_YEARLY_PRICE_ID:'max-year'}
  expect(businessRestartPrice('max-year','year',next)).toBe('max-year')
  expect(businessRestartPrice('max-year','month',next)).toBe('max-month')
  expect(businessRestartPrice('max-month','year',next)).toBe('max-year')
})

it('quotes the current Standard price for the agreed interval', () => {
  expect(businessRestartPrice('old-standard', 'month', prices)).toBe('standard-month')
  expect(businessRestartPrice('standard-year', 'year', prices)).toBe('standard-year')
})

it('requires a recognized Business price, including when Max configuration is missing', () => {
  expect(businessRestartPrice('unknown', 'month', prices)).toBeNull()
  expect(businessRestartPrice('max-month', 'month', {...prices, STRIPE_TEAM_MAX_MONTHLY_PRICE_ID: undefined})).toBeNull()
})
