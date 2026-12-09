import { describe, expect, it } from 'vitest'
import { expenseExportCsv, receiptExportFilename, exportBaseAmount } from '@/lib/expenses/export-values'
const expense = { date: '2026-12-04', supplier: 'Hotel', amount: 30, currency: 'EUR', amount_base: null, category: null, notes: null, gig: null }
describe('expense export amounts', () => {
 it('leaves unavailable conversion empty instead of relabelling euros as SEK', () => {
  expect(exportBaseAmount(expense, 'SEK')).toBeNull()
  expect(expenseExportCsv([expense], 'SEK', 'en').split('\n')[1]).toContain('"30";"EUR";"";')
 })
 it('preserves zero conversion and the actual company currency header', () => {
  expect(exportBaseAmount({...expense, amount_base: 0}, 'USD')).toBe(0)
  expect(expenseExportCsv([{...expense, amount_base: 0}], 'USD', 'en')).toContain('"Amount USD"')
 })
 it('names the receipt with the original amount and currency even when converted', () => {
  expect(receiptExportFilename({...expense, amount_base: 330}, 'pdf')).toBe('2026-12-04_Hotel_30.00_EUR.pdf')
 })
 it('escapes separators and quotes in all descriptive columns', () => {
  expect(expenseExportCsv([{...expense, gig: {project_name:'Show; "A"', venue:null}}], 'EUR', 'en')).toContain('"Show; ""A"""')
 })
})
