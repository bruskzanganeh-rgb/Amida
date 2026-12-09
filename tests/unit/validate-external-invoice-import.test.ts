import { describe, expect, it } from 'vitest'
import { reviewedImportError } from '@/lib/import/validate-reviewed-data'

const client = '11111111-1111-4111-8111-111111111111'
const gig = '22222222-2222-4222-8222-222222222222'
const base = {
  invoiceNumber: 263,
  invoiceDate: '2026-12-09',
  dueDate: '2027-01-08',
  subtotal: 24480,
  vatRate: 6,
  vatAmount: 1654,
  total: 26134,
}

describe('reviewed invoice import: external invoices', () => {
  it('accepts the historical shape without status or gigs', () => {
    expect(reviewedImportError('invoice', base)).toBeNull()
  })
  it('accepts sent and paid', () => {
    expect(reviewedImportError('invoice', { ...base, status: 'sent' })).toBeNull()
    expect(reviewedImportError('invoice', { ...base, status: 'paid' })).toBeNull()
  })
  it('rejects other statuses', () => {
    expect(reviewedImportError('invoice', { ...base, status: 'draft' })).toContain('status')
    expect(reviewedImportError('invoice', { ...base, status: 'overdue' })).toContain('status')
  })
  it('accepts gigs with a chosen client', () => {
    expect(reviewedImportError('invoice', { ...base, selectedClientId: client, gigIds: [gig] })).toBeNull()
  })
  it('requires a chosen client when linking gigs', () => {
    expect(reviewedImportError('invoice', { ...base, gigIds: [gig] })).toContain('client')
    expect(reviewedImportError('invoice', { ...base, selectedClientId: null, gigIds: [gig] })).toContain('client')
  })
  it('rejects malformed gig ids', () => {
    expect(reviewedImportError('invoice', { ...base, selectedClientId: client, gigIds: ['nope'] })).toContain('events')
    expect(reviewedImportError('invoice', { ...base, selectedClientId: client, gigIds: gig })).toContain('events')
  })
})

describe('reviewed invoice import: currency', () => {
  it('accepts every supported currency', () => {
    for (const currency of ['SEK', 'EUR', 'USD', 'GBP', 'DKK', 'NOK', 'CHF', 'CZK', 'PLN', 'BRL'])
      expect(reviewedImportError('invoice', { ...base, currency })).toBeNull()
  })
  it('rejects malformed currency', () => {
    expect(reviewedImportError('invoice', { ...base, currency: 'kr' })).toContain('currency')
    expect(reviewedImportError('invoice', { ...base, currency: 5 })).toContain('currency')
    expect(reviewedImportError('invoice', { ...base, currency: 'XYZ' })).toContain('currency')
  })
})
