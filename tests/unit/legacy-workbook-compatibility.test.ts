// @vitest-environment node
import { expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const require = createRequire(import.meta.url)
const XLSX = require('xlsx') as typeof import('xlsx')

it('preserves the legacy import sheet names, text codes, numeric amounts and timestamps', () => {
 const directory = mkdtempSync(join(tmpdir(), 'amida-workbook-'))
 try {
  const customers = [{ ZCUSTOMERNAME: 'Åsa & Öresund', ZCUSTOMERORGNO: '001234', ZCUSTOMERNUMBER: '0007', ZCUSTOMERTERMOFCREDIT: 30 }]
  const invoices = [{ ZINVOICECUSTOMERNAME: 'Åsa & Öresund', ZINVOICECUSTOMERNUMBER: '0007', ZINVOICEINVOICENUMBER: 42, ZINVOICEDATE: 812345678, ZINVOICENETSUM: 1200.50, ZINVOICETOTALVAT: 300.125, ZINVOICETOTALAMOUNT: 1500.625 }]
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(customers), 'ZASCUSTOMER')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(invoices), 'ZASINVOICE')
  const filename=join(directory,'test.xlsx')
  XLSX.writeFile(workbook,filename)
  const restored=XLSX.readFile(filename)
  expect(XLSX.utils.sheet_to_json(restored.Sheets.ZASCUSTOMER)).toEqual(customers)
  expect(XLSX.utils.sheet_to_json(restored.Sheets.ZASINVOICE)).toEqual(invoices)
 } finally { rmSync(directory,{recursive:true,force:true}) }
})
