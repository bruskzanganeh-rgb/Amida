import {beforeEach,expect,it} from 'vitest'
import {clearPendingInvoice,readPendingInvoice,writePendingInvoice,type InvoiceSaveAttempt} from '@/lib/invoices/pending-save'
const attempt:InvoiceSaveAttempt={p_request_id:'12345678-1234-1234-1234-123456789abc',p_invoice:{total:125,currency:'EUR',exchange_rate:11.2},p_lines:[{description:'Fee',amount:100,vat_rate:25}],p_gig_ids:[]}
beforeEach(()=>sessionStorage.clear())
it('recovers the exact request and rate only for its owner, including after clearing another account',()=>{
 writePendingInvoice(sessionStorage,'owner',attempt)
 expect(readPendingInvoice(sessionStorage,'member')).toBeNull()
 clearPendingInvoice(sessionStorage,'member')
 expect(readPendingInvoice(sessionStorage,'owner')).toEqual(attempt)
 clearPendingInvoice(sessionStorage,'owner')
 expect(readPendingInvoice(sessionStorage,'owner')).toBeNull()
})
it('does not silently treat damaged pending data as permission to create a new invoice',()=>{
 sessionStorage.setItem('amida:invoice-save:v1:owner','{"p_request_id":"bad"}')
 expect(()=>readPendingInvoice(sessionStorage,'owner')).toThrow()
})
