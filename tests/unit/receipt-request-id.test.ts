import {expect,it} from 'vitest'
import {receiptRequestId} from '@/lib/expenses/receipt-request-id'
it('keeps exact retries stable and separates account, company, values and file changes',()=>{
 const args=['request','user','company',{amount:10},new Uint8Array([1,2])] as const
 const first=receiptRequestId(...args)
 expect(receiptRequestId(...args)).toBe(first)
 expect(first).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-a[a-f0-9]{3}-[a-f0-9]{12}$/)
 for(const next of [receiptRequestId('other','user','company',args[3],args[4]),receiptRequestId('request','other','company',args[3],args[4]),receiptRequestId('request','user','other',args[3],args[4]),receiptRequestId('request','user','company',{amount:11},args[4]),receiptRequestId('request','user','company',args[3],new Uint8Array([2]))])expect(next).not.toBe(first)
})
