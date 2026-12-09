import { expect, it } from 'vitest'
import { currencyTotals } from '@/lib/currency/totals'
it('keeps foreign amounts separate and retains zero and credits', () => {
 expect(currencyTotals([{amount:100,currency:'SEK'},{amount:30,currency:'EUR'},{amount:-10,currency:'EUR'},{amount:0,currency:'USD'}])).toEqual([{currency:'EUR',amount:20},{currency:'SEK',amount:100},{currency:'USD',amount:0}])
})
it('does not invent a currency for missing values or an amount for null', () => {
 expect(currencyTotals([{amount:3,currency:null},{amount:2,currency:'eur'},{amount:null,currency:'SEK'}])).toEqual([{currency:'',amount:3},{currency:'EUR',amount:2}])
})
