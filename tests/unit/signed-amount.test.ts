import { describe, expect, it } from 'vitest'
import { parseAmount, signedAmount, splitTypedAmount, vatAmounts, withRefundSign } from '@/lib/expenses/signed-amount'
import { expenseTotals } from '@/lib/currency/expense-totals'

describe('amount entry', () => {
  it.each([
    ['33.88', 33.88],
    ['33,88', 33.88],
    ['1 234,5', 1234.5],
    ['0', 0],
    ['12.', 12],
    ['.5', 0.5],
  ])('reads %s', (text, expected) => expect(parseAmount(text)).toBe(expected))

  it.each(['', ' ', '-', 'abc', '1,234', '1.234', '1,234.50', '12 kr', 'Infinity', '1e3'])(
    'returns null instead of 0 or a guess for "%s"',
    (text) => expect(parseAmount(text)).toBeNull(),
  )

  it.each(['-33.88', '- 33.88', '−33.88', '–33.88'])('recognises the minus in "%s"', (text) =>
    expect(splitTypedAmount(text)).toEqual({ text: '33.88', negative: true }),
  )

  it('signs refunds and never produces -0', () => {
    expect(signedAmount('33,88', true)).toBe(-33.88)
    expect(signedAmount('33,88', false)).toBe(33.88)
    expect(signedAmount('', true)).toBeNull()
    expect(Object.is(withRefundSign(0, true), 0)).toBe(true)
  })

  it('keeps net + VAT = total for refunds, and marks unreadable input', () => {
    expect(vatAmounts('total', -125, 25)).toEqual({ subtotal: -100, vatAmount: -25, total: -125 })
    expect(vatAmounts('subtotal', -27.1, 25)).toEqual({ subtotal: -27.1, vatAmount: -6.77, total: -33.87 })
    expect(vatAmounts('total', null, 25).total).toBeNaN()
  })

  it('subtracts a refund from the purchase in totals', () => {
    const row = { currency: 'USD', amount_base: null }
    const [total] = expenseTotals(
      [
        { ...row, amount: 50 },
        { ...row, amount: -33.88 },
      ],
      'SEK',
    )
    expect(total.amount).toBeCloseTo(16.12)
  })
})
