import {it,expect} from 'vitest'
import {invoiceNetTotals} from '@/lib/currency/invoice-net-totals'
it('separates missing foreign rates and preserves cents',()=>{
 expect(invoiceNetTotals([{subtotal:100.25,currency:'SEK',exchange_rate:null},{subtotal:30.5,currency:'EUR',exchange_rate:null}], 'SEK')).toEqual([{currency:'EUR',amount:30.5},{currency:'SEK',amount:100.25}])
})
it('converts net instead of substituting a gross converted amount',()=>{
 expect(invoiceNetTotals([{subtotal:100,currency:'EUR',exchange_rate:11}], 'SEK')).toEqual([{currency:'SEK',amount:1100}])
})
it('rejects invalid rate fallbacks and does not invent unknown currency',()=>{
 expect(invoiceNetTotals([{subtotal:20,currency:'EUR',exchange_rate:0},{subtotal:5,currency:null,exchange_rate:11},{subtotal:0,currency:'USD',exchange_rate:12}], 'SEK')).toEqual([{currency:'',amount:5},{currency:'EUR',amount:20},{currency:'SEK',amount:0}])
})
