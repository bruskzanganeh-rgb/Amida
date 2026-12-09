import { expect, it } from 'vitest'
import { expenseMonthSummaries } from '@/lib/expenses/month-summary'
it('groups months in descending order while keeping currencies and cents',()=>{
 const rows=[{date:'2026-12-01',amount:30.25,currency:'EUR',amount_base:null,attachment_url:'receipt'},
 {date:'2026-12-02',amount:50,currency:'USD',amount_base:0,attachment_url:null},
 {date:'2025-12-01',amount:100.50,currency:'SEK',amount_base:null,attachment_url:null}]
 expect(expenseMonthSummaries(rows,'SEK')).toEqual([
 {year:2026,month:12,count:2,withReceipts:1,totals:[{currency:'EUR',amount:30.25},{currency:'SEK',amount:0}]},
 {year:2025,month:12,count:1,withReceipts:0,totals:[{currency:'SEK',amount:100.5}]}])
})
