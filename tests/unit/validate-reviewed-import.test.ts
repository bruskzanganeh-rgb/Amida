import {expect,it} from 'vitest'
import {reviewedImportError} from '@/lib/import/validate-reviewed-data'
const base={date:'2024-02-29',supplier:'Supplier',subtotal:-100,vatRate:25,vatAmount:-25,total:-125,currency:'SEK'}
it('preserves valid leap dates and negative credit amounts without recomputing',()=>{
 const input={...base};expect(reviewedImportError('expense',input)).toBeNull();expect(input).toEqual(base)
})
it.each(['2026-02-29','2026-04-31','2026-13-01','tomorrow'])('rejects invalid date %s',date=>{
 expect(reviewedImportError('expense',{...base,date})).toContain('Check date')
})
it.each([null,'125',Infinity,NaN])('rejects non-finite/non-numeric totals %s',total=>{
 expect(reviewedImportError('expense',{...base,total})).toContain('Check total')
})
it.each([null,undefined,''])('keeps existing missing-date fallback %s',date=>{
 expect(reviewedImportError('expense',{...base,date})).toBeNull()
})
it('does not silently alter reviewed mismatching amounts',()=>{
 expect(reviewedImportError('expense',{...base,total:-126})).toBeNull()
})
it('rejects an invalid selected client and fractional invoice number',()=>{
 expect(reviewedImportError('invoice',{...base,invoiceNumber:1.5})).toContain('invoice number')
 expect(reviewedImportError('invoice',{...base,invoiceNumber:1,selectedClientId:'invalid'})).toContain('valid client')
})
