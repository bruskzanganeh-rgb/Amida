import { categoryLabelStatic } from './categories'

type ExportExpense = {
  date: string; supplier: string; amount: number; currency: string | null
  amount_base: number | null; category: string | null; notes: string | null
  gig: { project_name: string | null; venue: string | null } | null
}

export function exportBaseAmount(expense: ExportExpense, baseCurrency: string): number | null {
  if (expense.currency?.toUpperCase() === baseCurrency.toUpperCase()) return expense.amount
  return expense.currency && expense.amount_base !== null && Number.isFinite(expense.amount_base)
    ? expense.amount_base : null
}

export function receiptExportFilename(expense: ExportExpense, ext: string): string {
  const supplier = expense.supplier.replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, '_').substring(0, 50)
  // The downloaded receipt is denominated in its original currency.
  return `${expense.date}_${supplier}_${expense.amount.toFixed(2)}_${expense.currency || 'unknown'}.${ext}`
}

export function expenseExportCsv(expenses: ExportExpense[], baseCurrency: string, locale: 'sv' | 'en'): string {
  const headers = locale === 'en'
    ? ['Date', 'Supplier', 'Amount', 'Currency', `Amount ${baseCurrency}`, 'Category', 'Notes', 'Event']
    : ['Datum', 'Leverantör', 'Belopp', 'Valuta', `Belopp ${baseCurrency}`, 'Kategori', 'Anteckningar', 'Uppdrag']
  const cell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`
  const rows = expenses.map(e => [e.date, e.supplier, e.amount, e.currency || '',
    exportBaseAmount(e, baseCurrency) ?? '', categoryLabelStatic(e.category, locale), e.notes || '',
    e.gig?.project_name || e.gig?.venue || ''])
  return [headers, ...rows].map(row => row.map(cell).join(';')).join('\n')
}
