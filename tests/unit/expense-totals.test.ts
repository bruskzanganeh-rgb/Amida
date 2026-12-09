import { expect, it } from 'vitest'
import { expenseTotals } from '@/lib/currency/expense-totals'
it('separates unconverted amounts and preserves a stored zero conversion',()=>{
 expect(expenseTotals([{amount:100,currency:'SEK',amount_base:null},{amount:30,currency:'EUR',amount_base:null},{amount:50,currency:'USD',amount_base:0},{amount:2,currency:'EUR',amount_base:22}], 'SEK')).toEqual([{currency:'EUR',amount:30},{currency:'SEK',amount:122}])
})
it('does not silently assign unknown currency to the company currency',()=>{
 expect(expenseTotals([{amount:12,currency:null,amount_base:null}], 'SEK')).toEqual([{currency:'',amount:12}])
})
