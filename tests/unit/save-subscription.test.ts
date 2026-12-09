import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({from:vi.fn(),single:vi.fn(),eq:vi.fn()}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:m.from})}))
import { saveSubscription } from '@/lib/save-subscription'
beforeEach(()=>{
 const q={update:vi.fn().mockReturnThis(),eq:m.eq,select:vi.fn().mockReturnThis(),single:m.single};m.eq.mockReturnValue(q);m.from.mockReturnValue(q)
})
it.each([{data:null,error:null},{data:null,error:{message:'unavailable'}}])('rejects unconfirmed writes',async response=>{
 m.single.mockResolvedValue(response)
 await expect(saveSubscription('caller',{plan:'pro'})).rejects.toThrow()
})
it('saves only the authenticated caller row',async()=>{
 m.single.mockResolvedValue({data:{id:'saved'},error:null})
 await expect(saveSubscription('caller',{plan:'pro'})).resolves.toBeUndefined()
 expect(m.eq).toHaveBeenCalledWith('user_id','caller')
})

it('conditions the write on the originally read version and rejects lost races',async()=>{
 m.single.mockResolvedValue({data:null,error:null})
 await expect(saveSubscription('caller',{plan:'pro'},'2026-12-04T10:00:00Z')).rejects.toThrow()
 expect(m.eq).toHaveBeenCalledWith('updated_at','2026-12-04T10:00:00Z')
})
