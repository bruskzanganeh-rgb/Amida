import { describe, it, expect } from 'vitest'
import { invoicePaymentTermsDays } from '@/lib/invoices/payment-terms'

describe('invoicePaymentTermsDays', () => {
  it('uses the invoice dates instead of the client default', () => {
    expect(invoicePaymentTermsDays('2026-12-04', '2027-02-02', 30)).toBe(60)
  })

  it('is not thrown off by daylight saving changes', () => {
    expect(invoicePaymentTermsDays('2026-03-20', '2026-04-19', 10)).toBe(30)
    expect(invoicePaymentTermsDays('2026-10-10', '2026-11-09', 10)).toBe(30)
  })

  it('accepts timestamps', () => {
    expect(invoicePaymentTermsDays('2026-12-04T00:00:00Z', '2026-12-19T00:00:00Z')).toBe(15)
  })

  it('falls back to the client default when dates are missing or invalid', () => {
    expect(invoicePaymentTermsDays('', '2027-02-02', 30)).toBe(30)
    expect(invoicePaymentTermsDays('2026-12-04', 'nope', 20)).toBe(20)
    expect(invoicePaymentTermsDays('2026-12-04', '2026-12-01', 30)).toBe(30)
    expect(invoicePaymentTermsDays(null, undefined)).toBeNull()
  })
})
