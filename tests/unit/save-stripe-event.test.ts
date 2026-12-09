import {expect,it,vi} from 'vitest'
import {saveStripeEvent} from '@/lib/save-stripe-event'
it.each([1700000000,1700000001])('rejects stale snapshot when current event timestamp is %s',async timestamp=>{
 const write={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),lte:vi.fn().mockReturnThis(),select:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:null,error:null})}
 const read={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:{stripe_event_created:1700000000},error:null})}
 const client={from:vi.fn().mockReturnValueOnce(write).mockReturnValueOnce(read)}
 await expect(saveStripeEvent(client as never,{userId:'user',subscriptionId:'sub',expectedUpdatedAt:'original-version'},{plan:'pro'},timestamp)).rejects.toThrow()
 expect(write.eq).toHaveBeenCalledWith('updated_at','original-version')
})
it('still acknowledges genuinely older events without rewriting newer state',async()=>{
 const chain={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),lte:vi.fn().mockReturnThis(),select:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{stripe_event_created:200},error:null})}
 await expect(saveStripeEvent({from:()=>chain} as never,{userId:'user',expectedUpdatedAt:'old'},{plan:'pro'},100)).resolves.toBeUndefined()
})
