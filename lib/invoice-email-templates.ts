import { format } from 'date-fns'
import { sv, enGB } from 'date-fns/locale'
import { parseLocalDate } from '@/lib/dates'

// Default subject/body for invoice + reminder emails. The language follows the
// CLIENT's invoice_language (the recipient), not the sender's UI locale.

export type EmailLang = 'sv' | 'en'

export function emailLang(invoiceLanguage: string | null | undefined): EmailLang {
  return invoiceLanguage === 'en' ? 'en' : 'sv'
}

function formatTotal(total: number, currency: string | null | undefined, lang: EmailLang) {
  const code = currency || 'SEK'
  if (lang === 'en') {
    return `${total.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${code}`
  }
  const label = code === 'EUR' ? '€' : code === 'USD' ? '$' : code === 'GBP' ? '£' : 'kr'
  return `${total.toLocaleString('sv-SE')} ${label}`
}

function formatDue(dueDate: string, lang: EmailLang) {
  return format(parseLocalDate(dueDate), 'PPP', { locale: lang === 'en' ? enGB : sv })
}

type InvoiceEmailInput = {
  lang: EmailLang
  number: number
  total: number
  currency: string | null | undefined
  dueDate: string
  company: string
}

export function invoiceEmail({ lang, number, total, currency, dueDate, company }: InvoiceEmailInput) {
  const amount = formatTotal(total, currency, lang)
  const due = formatDue(dueDate, lang)
  if (lang === 'en') {
    return {
      subject: `Invoice #${number} - ${company}`,
      body: `Dear Sir/Madam,\n\nPlease find attached invoice #${number} for ${amount}.\n\nDue date: ${due}\n\nBest regards,\n${company}`,
    }
  }
  return {
    subject: `Faktura #${number} - ${company}`,
    body: `Hej,\n\nBifogat finner du faktura #${number} på ${amount}.\n\nFörfallodatum: ${due}\n\nMed vänliga hälsningar,\n${company}`,
  }
}

type ReminderEmailInput = InvoiceEmailInput & {
  daysOverdue: number
  // Already-labelled payment line, e.g. "Bankgiro: 5108-2667"
  paymentLine: string | null
}

export function reminderEmail({
  lang,
  number,
  total,
  currency,
  dueDate,
  company,
  daysOverdue,
  paymentLine,
}: ReminderEmailInput) {
  const amount = formatTotal(total, currency, lang)
  const due = formatDue(dueDate, lang)
  const payment = paymentLine ? `${paymentLine}\n` : ''
  if (lang === 'en') {
    return {
      subject: `Reminder - Invoice #${number}`,
      body: `Dear Sir/Madam,\n\nThis is a friendly reminder that invoice #${number} for ${amount} was due on ${due}, which is now ${daysOverdue} days overdue.\n\nWe kindly ask that payment be made at your earliest convenience.\n\n${payment}Please reference invoice #${number} when making payment.\n\nThe invoice is attached for your convenience.\n\nBest regards,\n${company}`,
    }
  }
  return {
    subject: `Påminnelse - Faktura #${number}`,
    body: `Hej,\n\nVi vill påminna om att faktura #${number} på ${amount} förföll till betalning den ${due}, dvs för ${daysOverdue} dagar sedan.\n\nVi ber vänligen om att betalningen sker omgående.\n\n${payment}Ange fakturanummer #${number} som referens vid betalning.\n\nFakturan bifogas för er bekvämlighet.\n\nMed vänliga hälsningar,\n${company}`,
  }
}

// Pick the payment detail to show: bankgiro first, then account number, then IBAN.
export function paymentLine(
  company: { bankgiro?: string | null; bank_account?: string | null; iban?: string | null },
  lang: EmailLang,
): string | null {
  if (company.bankgiro?.trim()) return `Bankgiro: ${company.bankgiro.trim()}`
  if (company.bank_account?.trim())
    return `${lang === 'en' ? 'Bank account' : 'Kontonummer'}: ${company.bank_account.trim()}`
  if (company.iban?.trim()) return `IBAN: ${company.iban.trim()}`
  return null
}
