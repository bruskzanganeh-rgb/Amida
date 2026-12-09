import {describe,it,expect} from 'vitest'
import {chartBaseFee,unconvertedChartFees,allocateWorkedYear,hasIncompleteWorkDates} from '@/lib/currency/chart-fees'
const gig={date:'2026-12-31',fee:100,fee_base:null,currency:'EUR',total_days:2,gig_dates:[{date:'2026-12-31'},{date:'2027-01-01'}]}
describe('chart currency safety',()=>{
 it('preserves verified foreign zero instead of using original fee',()=>expect(chartBaseFee({...gig,fee_base:0},'SEK')).toBe(0))
 it('uses original amount when already in the base currency',()=>expect(chartBaseFee({...gig,currency:'SEK',fee_base:999},'SEK')).toBe(100))
 it('does not label unconverted or unknown currency as base currency',()=>{
  expect(chartBaseFee(gig,'SEK')).toBeNull()
  expect(chartBaseFee({...gig,currency:null,fee_base:100},'SEK')).toBeNull()
 })
 it('retains existing workday allocation across the year boundary',()=>{
  expect(unconvertedChartFees([gig],'SEK','2026','workday')).toEqual([{currency:'EUR',amount:50}])
  expect(unconvertedChartFees([gig],'SEK','2027','workday')).toEqual([{currency:'EUR',amount:50}])
  expect(unconvertedChartFees([gig],'SEK','all','workday')).toEqual([{currency:'EUR',amount:100}])
 })
 it('retains invoiced mode attribution to starting date',()=>{
  expect(unconvertedChartFees([gig],'SEK','2026','invoice')).toEqual([{currency:'EUR',amount:100}])
  expect(unconvertedChartFees([gig],'SEK','2027','invoice')).toEqual([])
 })
 it('does not present a converted fee as missing or merge different currencies',()=>{
  expect(unconvertedChartFees([gig,{...gig,currency:'USD'},{...gig,fee_base:1100}],'SEK','all','invoice')).toEqual([{currency:'EUR',amount:100},{currency:'USD',amount:100}])
 })
})

it('allocates summaries across years without mutating original gig or losing currency',()=>{
 const original={...gig,fee:200.98,fee_base:2200.22}
 expect(allocateWorkedYear(original,'2026')).toMatchObject({fee:100.49,fee_base:1100.11,total_days:1,currency:'EUR'})
 expect(allocateWorkedYear(original,'2027')).toMatchObject({fee:100.49,total_days:1})
 expect(allocateWorkedYear(original,'all')).toMatchObject({fee:200.98,total_days:2})
 expect(original.fee).toBe(200.98)
 expect(allocateWorkedYear(gig,'2026').fee_base).toBeNull()
 expect(allocateWorkedYear(original,'2025')).toMatchObject({fee:0,total_days:0})
})

it('keeps remaining dates in ongoing gigs and returns their next date',()=>{
 const ongoing={...gig,date:'2026-12-01',fee:300,total_days:3,gig_dates:[{date:'2026-12-01'},{date:'2026-12-31'},{date:'2027-01-01'}]}
 expect(allocateWorkedYear(ongoing,'2026','2026-12-04')).toMatchObject({date:'2026-12-31',fee:100,total_days:1})
 expect(allocateWorkedYear(ongoing,'all','2026-12-04')).toMatchObject({date:'2026-12-31',fee:200,total_days:2})
 expect(allocateWorkedYear(ongoing,'2027','2026-12-04')).toMatchObject({date:'2027-01-01',fee:100,total_days:1})
 expect(allocateWorkedYear(ongoing,'all','2027-01-02')).toMatchObject({fee:0,total_days:0})
 expect(allocateWorkedYear(ongoing,'all','2026-12-31').total_days).toBe(2)
})

it.each([0,1,7,null])('recorded dates preserve the full fee despite stale cached count %s',cached=>{
 const stale={...gig,total_days:cached,fee:200,fee_base:null}
 expect(allocateWorkedYear(stale,'all')).toMatchObject({fee:200,total_days:2})
 expect(allocateWorkedYear(stale,'2026')).toMatchObject({fee:100,total_days:1})
 expect(unconvertedChartFees([stale],'SEK','2026','workday')).toEqual([{currency:'EUR',amount:100}])
})

it('flags unknown and multi-day legacy dates without flagging a valid one-day fallback',()=>{
 for(const count of [0,null,3])expect(hasIncompleteWorkDates({...gig,total_days:count,gig_dates:[]})).toBe(true)
 expect(hasIncompleteWorkDates({...gig,total_days:1,gig_dates:[]})).toBe(false)
 expect(hasIncompleteWorkDates({...gig,total_days:0})).toBe(false)
})
