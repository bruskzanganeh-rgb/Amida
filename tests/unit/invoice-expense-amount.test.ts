import {expect,it,vi} from 'vitest'
import {invoiceExpenseAmount} from '@/lib/invoices/expense-amount'
it('uses original currency for foreign invoices instead of relabelling company amount',async()=>{
 const rate=vi.fn()
 expect(await invoiceExpenseAmount({amount:30,amount_base:330,currency:'EUR'},'EUR','SEK',rate)).toBe(30)
 expect(rate).not.toHaveBeenCalled()
})
it('preserves a stored zero and fetches missing or third-currency conversion',async()=>{
 const rate=vi.fn().mockResolvedValue(1.2)
 expect(await invoiceExpenseAmount({amount:30,amount_base:0,currency:'EUR'},'SEK','SEK',rate)).toBe(0)
 expect(await invoiceExpenseAmount({amount:30,amount_base:330,currency:'EUR'},'USD','SEK',rate)).toBe(36)
 expect(rate).toHaveBeenCalledWith('EUR','USD')
 expect(await invoiceExpenseAmount({amount:30,amount_base:null,currency:'EUR'},'SEK','SEK',rate)).toBe(36)
})
it('never falls back to original amount under a new currency after failure',async()=>{
 await expect(invoiceExpenseAmount({amount:30,amount_base:null,currency:'EUR'},'SEK','SEK',async()=>{throw new Error('offline')})).rejects.toThrow('offline')
 await expect(invoiceExpenseAmount({amount:30,amount_base:null,currency:null},'SEK','SEK',async()=>1)).rejects.toThrow()
 await expect(invoiceExpenseAmount({amount:30,amount_base:null,currency:'EUR'},'USD','SEK',async()=>NaN)).rejects.toThrow()
})
