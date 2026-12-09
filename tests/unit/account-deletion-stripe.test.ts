import {expect,it,vi} from 'vitest'
import type Stripe from 'stripe'
import {cancelTrackedSubscriptionForDeletion} from '@/lib/account-deletion-stripe'
const identity={subscriptionId:'sub_test',customerId:'cus_test'}
const sub=(status='active',changes={})=>({id:'sub_test',customer:'cus_test',status,...changes})
function client(){return {subscriptions:{retrieve:vi.fn(),cancel:vi.fn()}}}
it('verifies ownership before cancellation and confirms the final external state',async()=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValueOnce(sub()).mockResolvedValueOnce(sub('canceled'));s.subscriptions.cancel.mockResolvedValue(sub('canceled'))
 expect(await cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).toEqual({...identity,status:'canceled'})
 expect(s.subscriptions.cancel).toHaveBeenCalledWith('sub_test',{invoice_now:false,prorate:false})
 expect(s.subscriptions.retrieve).toHaveBeenCalledTimes(2)
})
it.each([{customer:'cus_other'},{id:'sub_other'},{customer:{id:'cus_other'}}])('does not cancel mismatched billing identity %j',async changes=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValue(sub('active',changes))
 await expect(cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).rejects.toThrow('ownership')
 expect(s.subscriptions.cancel).not.toHaveBeenCalled()
})
it('retries an already canceled subscription without another cancellation',async()=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValue(sub('canceled',{customer:{id:'cus_test'}}))
 await expect(cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).resolves.toMatchObject({status:'canceled'})
 expect(s.subscriptions.cancel).not.toHaveBeenCalled()
})
it('reconciles a lost cancellation response with verified server state',async()=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValueOnce(sub()).mockResolvedValue(sub('canceled'));s.subscriptions.cancel.mockRejectedValue(new Error('timeout'))
 await expect(cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).resolves.toMatchObject({status:'canceled'})
 expect(s.subscriptions.cancel).toHaveBeenCalledTimes(1)
})
it('does not confirm a timeout when the subscription remains active',async()=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValue(sub());s.subscriptions.cancel.mockRejectedValue(new Error('timeout'))
 await expect(cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).rejects.toThrow('timeout')
})
it('does not trust the cancellation response without a final read',async()=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValue(sub());s.subscriptions.cancel.mockResolvedValue(sub('canceled'))
 await expect(cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).rejects.toThrow('not confirmed')
})
it('does not confirm cancellation when its final verification is unavailable',async()=>{
 const s=client();s.subscriptions.retrieve.mockResolvedValueOnce(sub()).mockRejectedValue(new Error('offline'));s.subscriptions.cancel.mockResolvedValue(sub('canceled'))
 await expect(cancelTrackedSubscriptionForDeletion(s as unknown as Stripe,identity)).rejects.toThrow('offline')
})
