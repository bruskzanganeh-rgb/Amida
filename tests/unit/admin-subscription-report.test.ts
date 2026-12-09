import { beforeEach, expect, it, vi } from 'vitest'
import { recurringStripeTotals } from '@/lib/admin-subscription-report'

const { retrieve } = vi.hoisted(() => ({ retrieve: vi.fn() }))
vi.mock('@/lib/stripe', () => ({ getStripe: () => ({ prices: { retrieve } }) }))
beforeEach(() => {
  retrieve.mockReset()
})

it('uses each stored contract price and rounds only the combined monthly total', async () => {
  const values: Record<string, [number, string]> = {
    old: [4900, 'month'],
    pro: [7900, 'month'],
    business: [12900, 'month'],
    annual: [49900, 'year'],
  }
  retrieve.mockImplementation(async (id: string) => ({
    currency: 'sek',
    unit_amount: values[id][0],
    recurring: { interval: values[id][1], interval_count: 1 },
  }))
  expect(await recurringStripeTotals(['old', 'pro', 'business', 'annual', 'annual'])).toEqual({
    mrr: 340.17,
    arr: 4082,
    monthlySubscribers: 3,
    yearlySubscribers: 2,
  })
  expect(retrieve).toHaveBeenCalledTimes(4)
})

it('distinguishes no active contracts from a missing price or a provider failure', async () => {
  expect((await recurringStripeTotals([])).mrr).toBe(0)
  expect((await recurringStripeTotals([null])).mrr).toBeNull()
  retrieve.mockRejectedValue(new Error('unavailable'))
  expect((await recurringStripeTotals(['price'])).mrr).toBeNull()
})
