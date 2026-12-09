import { expect, it, vi } from 'vitest'
import { convertInvoiceLines } from '@/lib/invoices/convert-lines'
it('converts edited gig, receipt and manual amounts together, preserving metadata',async()=>{
 const lines=[{amount:'105',sourceGigId:'gig'},{amount:'35',expenseId:'receipt'},{amount:'50',description:'manual'},{amount:''},{amount:'0'},{amount:'-10'}]
 const rate=vi.fn().mockResolvedValue(.1)
 expect(await convertInvoiceLines(lines,'SEK','EUR',rate)).toEqual(lines.map((line,i)=>({...line,amount:['10.5','3.5','5','','0','-1'][i]})))
 expect(lines[0].amount).toBe('105');expect(rate).toHaveBeenCalledTimes(1)
})
it('does not request conversion for same currency or an empty form',async()=>{
 const rate=vi.fn()
 expect(await convertInvoiceLines([{amount:'100'}],'EUR','EUR',rate)).toEqual([{amount:'100'}])
 expect(await convertInvoiceLines([{amount:''}],'SEK','EUR',rate)).toEqual([{amount:''}])
 expect(rate).not.toHaveBeenCalled()
})
it('fails as a whole without mutating amounts on invalid input or unavailable rate',async()=>{
 const lines=[{amount:'100'},{amount:'50'}]
 for(const value of [0,-1,NaN,Infinity])await expect(convertInvoiceLines(lines,'SEK','EUR',async()=>value)).rejects.toThrow()
 await expect(convertInvoiceLines(lines,'SEK','EUR',async()=>{throw new Error('offline')})).rejects.toThrow('offline')
 await expect(convertInvoiceLines([{amount:'bad'}],'SEK','EUR',async()=>1)).rejects.toThrow()
 expect(lines).toEqual([{amount:'100'},{amount:'50'}])
})
