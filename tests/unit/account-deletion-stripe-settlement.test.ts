import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({inspect:vi.fn(),cancel:vi.fn()}))
vi.mock('@/lib/account-deletion-billing-inventory',()=>({inspectAccountDeletionBilling:m.inspect}))
vi.mock('@/lib/account-deletion-stripe',()=>({cancelTrackedSubscriptionForDeletion:m.cancel}))
import {settleStripeAccountDeletion,inspectStripeDeletionReadiness} from '@/lib/account-deletion-stripe-settlement'
const identity={userId:'user',customerId:'cus_test',subscriptionId:'sub_test'}
const stripe={subscriptionSchedules:{retrieve:vi.fn()}}
beforeEach(()=>{vi.clearAllMocks();m.inspect.mockResolvedValue({clear:true,outstanding:[]});m.cancel.mockResolvedValue({status:'canceled'})})
it('cancels only the tracked subscription after readiness and lease checks, then inventories again',async()=>{
 m.inspect.mockResolvedValueOnce({clear:false,outstanding:[{kind:'subscription',id:'sub_test'}]}).mockResolvedValueOnce({clear:true,outstanding:[]})
 const lease=vi.fn().mockResolvedValue(undefined)
 expect(await settleStripeAccountDeletion(stripe as never,identity,lease)).toEqual({settled:true})
 expect(lease).toHaveBeenCalledTimes(3);expect(m.inspect).toHaveBeenCalledTimes(2);expect(m.cancel).toHaveBeenCalledWith(stripe,{customerId:'cus_test',subscriptionId:'sub_test'})
})
it.each(['checkout','invoice','invoice_item','payment','subscription'])('blocks outstanding %s before cancellation',async kind=>{
 m.inspect.mockResolvedValue({clear:false,outstanding:[{kind,id:'other'}]})
 await expect(settleStripeAccountDeletion(stripe as never,identity,async()=>{})).rejects.toThrow('Outstanding');expect(m.cancel).not.toHaveBeenCalled()
})
it('accepts only a schedule attached to the tracked owned subscription',async()=>{
 m.inspect.mockResolvedValue({clear:false,outstanding:[{kind:'schedule',id:'sched'}]})
 stripe.subscriptionSchedules.retrieve.mockResolvedValue({id:'sched',customer:'cus_test',subscription:'sub_test'})
 await expect(inspectStripeDeletionReadiness(stripe as never,identity)).resolves.toBeTruthy()
 stripe.subscriptionSchedules.retrieve.mockResolvedValue({id:'sched',customer:'cus_test',subscription:'other'})
 await expect(inspectStripeDeletionReadiness(stripe as never,identity)).rejects.toThrow('schedule')
})
it('rejects new obligations appearing after cancellation',async()=>{
 m.inspect.mockResolvedValueOnce({clear:true,outstanding:[]}).mockResolvedValueOnce({clear:false,outstanding:[{kind:'invoice',id:'new'}]})
 await expect(settleStripeAccountDeletion(stripe as never,identity,async()=>{})).rejects.toThrow('not be confirmed')
})
it('does not cancel after lease loss',async()=>{
 const lease=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('lease lost'))
 await expect(settleStripeAccountDeletion(stripe as never,identity,lease)).rejects.toThrow('lease lost');expect(m.cancel).not.toHaveBeenCalled()
})
it('handles customer-only settled history without inventing a subscription',async()=>{
 expect(await settleStripeAccountDeletion(stripe as never,{...identity,subscriptionId:null},async()=>{})).toEqual({settled:true});expect(m.cancel).not.toHaveBeenCalled()
})
