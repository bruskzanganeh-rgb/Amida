import { describe, it, expect } from 'vitest'
import { emailLang, invoiceEmail, reminderEmail, paymentLine } from '@/lib/invoice-email-templates'

const base = { number: 260, total: 11935.42, dueDate: '2026-11-10', company: 'Acme AB' }

describe('emailLang', () => {
  it('maps en to en and everything else to sv', () => {
    expect(emailLang('en')).toBe('en')
    expect(emailLang('sv')).toBe('sv')
    expect(emailLang(null)).toBe('sv')
    expect(emailLang(undefined)).toBe('sv')
  })
})

describe('invoiceEmail', () => {
  it('writes English text with currency code and English date', () => {
    const { subject, body } = invoiceEmail({ ...base, lang: 'en', currency: 'SEK' })
    expect(subject).toBe('Invoice #260 - Acme AB')
    expect(body).toContain('invoice #260 for 11,935.42 SEK')
    expect(body).toContain('Due date: 10 November 2026')
    expect(body).toContain('Best regards,\nAcme AB')
  })

  it('writes Swedish text with kr and Swedish date', () => {
    const { subject, body } = invoiceEmail({ ...base, lang: 'sv', currency: null })
    expect(subject).toBe('Faktura #260 - Acme AB')
    expect(body).toContain('kr.')
    expect(body).toContain('Förfallodatum: 10 november 2026')
  })

  it('uses currency symbols for EUR/USD/GBP in Swedish', () => {
    expect(invoiceEmail({ ...base, lang: 'sv', currency: 'EUR' }).body).toContain('€')
    expect(invoiceEmail({ ...base, lang: 'sv', currency: 'USD' }).body).toContain('$')
    expect(invoiceEmail({ ...base, lang: 'sv', currency: 'GBP' }).body).toContain('£')
  })
})

describe('reminderEmail', () => {
  const r = { ...base, currency: 'SEK', daysOverdue: 5 }

  it('includes the payment line when given', () => {
    const { subject, body } = reminderEmail({ ...r, lang: 'sv', paymentLine: 'Bankgiro: 5108-2667' })
    expect(subject).toBe('Påminnelse - Faktura #260')
    expect(body).toContain('för 5 dagar sedan')
    expect(body).toContain('Bankgiro: 5108-2667\nAnge fakturanummer #260')
  })

  it('omits the payment line when missing', () => {
    const { subject, body } = reminderEmail({ ...r, lang: 'en', paymentLine: null })
    expect(subject).toBe('Reminder - Invoice #260')
    expect(body).toContain('5 days overdue')
    expect(body).toContain('convenience.\n\nPlease reference invoice #260')
  })
})

describe('paymentLine', () => {
  it('prefers bankgiro, then account number, then IBAN', () => {
    expect(paymentLine({ bankgiro: '5108-2667', bank_account: '123' }, 'sv')).toBe('Bankgiro: 5108-2667')
    expect(paymentLine({ bankgiro: ' ', bank_account: '8327-9 123' }, 'sv')).toBe('Kontonummer: 8327-9 123')
    expect(paymentLine({ bank_account: '8327-9 123' }, 'en')).toBe('Bank account: 8327-9 123')
    expect(paymentLine({ iban: 'SE00 1234' }, 'en')).toBe('IBAN: SE00 1234')
    expect(paymentLine({}, 'sv')).toBeNull()
  })
})
