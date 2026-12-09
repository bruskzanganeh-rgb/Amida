import {expect,it} from 'vitest'
import {invoiceVatDisplay} from '@/lib/invoices/vat-display'
it('keeps mixed VAT breakdown when it reconciles with saved totals',()=>{
 expect(invoiceVatDisplay([{amount:120,vat_rate:25},{amount:380,vat_rate:0}],500,30).groups).toEqual([{rate:0,basis:380,amount:0},{rate:25,basis:120,amount:30}])
})
it('shows authoritative corrected VAT without inventing a rate or tax basis',()=>{
 expect(invoiceVatDisplay([{amount:120,vat_rate:25},{amount:380,vat_rate:0}],500,100)).toEqual({groups:[],amount:100})
 expect(invoiceVatDisplay([{amount:100,vat_rate:25}],120,25).groups).toEqual([])
 expect(invoiceVatDisplay([],100,12)).toEqual({groups:[],amount:12})
})
it('handles exempt and reverse-charge rows without adding VAT',()=>{
 expect(invoiceVatDisplay([{amount:100,vat_rate:25,is_vat_exempt:true}],100,0).groups).toEqual([{rate:0,basis:100,amount:0}])
 expect(invoiceVatDisplay([{amount:100,vat_rate:25}],100,0,true).groups).toEqual([{rate:0,basis:100,amount:0}])
})
it('does not show a rounded breakdown that differs by a cent from the header',()=>{
 expect(invoiceVatDisplay([{amount:.02,vat_rate:25},{amount:.083334,vat_rate:6}],.10,.01).groups).toEqual([])
})
