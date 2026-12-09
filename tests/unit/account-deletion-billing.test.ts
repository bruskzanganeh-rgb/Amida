import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({stripe:{},ready:vi.fn(),settle:vi.fn(),inventory:vi.fn()}))
vi.mock('@/lib/stripe',()=>({getStripe:()=>m.stripe}))
vi.mock('@/lib/account-deletion-stripe-settlement',()=>({inspectStripeDeletionReadiness:m.ready,settleStripeAccountDeletion:m.settle}))
vi.mock('@/lib/account-deletion-billing-inventory',()=>({inspectAccountDeletionBilling:m.inventory}))
import {inspectDeletionBilling,settleDeletionBilling,verifyDeletionBillingSettled} from '@/lib/account-deletion-billing'
const billing={provider:'stripe',customerId:'cus_test',subscriptionId:'sub_test',appleTransactionId:null}
beforeEach(()=>{vi.clearAllMocks();m.inventory.mockResolvedValue({clear:true})})
it('binds readiness and settlement to the frozen customer and verified user',async()=>{
 const lease=vi.fn().mockResolvedValue(undefined)
 await inspectDeletionBilling('user',billing);await settleDeletionBilling('user',billing,lease);await verifyDeletionBillingSettled('user',billing)
 expect(m.ready).toHaveBeenCalledWith(m.stripe,{userId:'user',customerId:'cus_test',subscriptionId:'sub_test'})
 expect(m.settle).toHaveBeenCalledWith(m.stripe,{userId:'user',customerId:'cus_test',subscriptionId:'sub_test'},lease)
 expect(m.inventory).toHaveBeenCalledWith(m.stripe,'user','cus_test')
})
it.each([{...billing,provider:'apple'},{...billing,appleTransactionId:'apple_test'},{...billing,customerId:null},{...billing,provider:'unknown'}])('blocks unresolved identity %j',async invalid=>{
 await expect(inspectDeletionBilling('user',invalid)).rejects.toThrow();expect(m.ready).not.toHaveBeenCalled()
 await expect(settleDeletionBilling('user',invalid,async()=>{})).rejects.toThrow();expect(m.settle).not.toHaveBeenCalled()
})
it('does not contact Stripe for a Free account without external references',async()=>{
 const lease=vi.fn().mockResolvedValue(undefined),free={provider:'none',customerId:null,subscriptionId:null,appleTransactionId:null}
 await inspectDeletionBilling('user',free);await settleDeletionBilling('user',free,lease);await verifyDeletionBillingSettled('user',free)
 expect(m.ready).not.toHaveBeenCalled();expect(m.inventory).not.toHaveBeenCalled();expect(lease).toHaveBeenCalledTimes(1)
})
it('stops destructive stages if a new obligation appears after settlement',async()=>{
 m.inventory.mockResolvedValue({clear:false})
 await expect(verifyDeletionBillingSettled('user',billing)).rejects.toThrow('not settled')
})

it('allows informed Apple account removal without calling Stripe or claiming cancellation',async()=>{
 const apple={provider:'apple',customerId:null,subscriptionId:null,appleTransactionId:'123',appleBillingAcknowledged:true}
 const lease=vi.fn().mockResolvedValue(undefined)
 await inspectDeletionBilling('user',apple);await settleDeletionBilling('user',apple,lease);await verifyDeletionBillingSettled('user',apple)
 expect(lease).toHaveBeenCalledOnce();expect(m.ready).not.toHaveBeenCalled();expect(m.settle).not.toHaveBeenCalled();expect(m.inventory).not.toHaveBeenCalled()
})
it.each([undefined,false])('rejects Apple removal without persisted acknowledgment: %s',async ack=>{
 const apple={provider:'apple',customerId:null,subscriptionId:null,appleTransactionId:'123',appleBillingAcknowledged:ack}
 await expect(inspectDeletionBilling('user',apple)).rejects.toThrow()
 await expect(verifyDeletionBillingSettled('user',apple)).rejects.toThrow()
})
it('does not bypass Stripe references even with Apple acknowledgment',async()=>{
 await expect(inspectDeletionBilling('user',{...billing,provider:'apple',appleTransactionId:'123',appleBillingAcknowledged:true})).rejects.toThrow()
})
