import { beforeEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:m.from,rpc:m.rpc})}))
vi.mock('@/lib/effective-subscription',()=>({getEffectiveSubscription:async()=>({plan:'free'})}))
import { checkUsageLimit, checkStorageQuota } from '@/lib/usage'
const rows=(limit='3')=>Object.entries({free_invoice_limit:limit,free_receipt_scan_limit:'5',free_email_send_limit:'3',free_storage_mb:'50'}).map(([key,value])=>({key,value}))
function setup(data:unknown,error:unknown=null,count=0){
 m.from.mockImplementation(table=>table==='platform_config'?{select:()=>({in:async()=>({data,error})})}:{select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:async()=>({data:{invoice_count:count},error:null})})
}
beforeEach(()=>vi.clearAllMocks())
it.each([undefined,'','-1','abc','3oops','1.5','Infinity'])('rejects invalid invoice configuration %s',async(value)=>{
 const data=rows();data[0].value=value as string;setup(data)
 await expect(checkUsageLimit('user','invoice')).rejects.toThrow()
})
it('does not interpret read failure as unlimited',async()=>{
 setup(null,{message:'unavailable'})
 await expect(checkUsageLimit('user','invoice')).rejects.toThrow()
})
it('preserves explicitly configured unlimited usage',async()=>{
 setup(rows('0'))
 await expect(checkUsageLimit('user','invoice')).resolves.toEqual({allowed:true,current:0,limit:Infinity})
})
it.each([[2,true],[3,false],[4,false]])('enforces the actual configured limit at %s',async(count,allowed)=>{
 setup(rows(),null,count)
 await expect(checkUsageLimit('user','invoice')).resolves.toEqual({allowed,current:count,limit:3})
})

it.each([null, -1, 1.5, '100', Number.MAX_SAFE_INTEGER+1])('rejects invalid storage total %s',async data=>{
 setup(rows())
 m.rpc.mockResolvedValue({data,error:null})
 await expect(checkStorageQuota('user')).rejects.toThrow('Storage usage unavailable')
})
it('rejects a failed storage aggregate',async()=>{
 setup(rows())
 m.rpc.mockResolvedValue({data:0,error:{code:'42501'}})
 await expect(checkStorageQuota('user')).rejects.toThrow('Storage usage unavailable')
})
it('uses the complete server total for quota decisions',async()=>{
 setup(rows())
 m.rpc.mockResolvedValue({data:60*1024*1024,error:null})
 await expect(checkStorageQuota('user')).resolves.toMatchObject({allowed:false,usedBytes:60*1024*1024})
 expect(m.rpc).toHaveBeenCalledWith('storage_usage_bytes',{p_user_id:'user'})
})

it.each([[99,true],[100,true],[101,false]])('checks incoming %s bytes against remaining space',async(size,allowed)=>{
 setup(rows())
 m.rpc.mockResolvedValue({data:50*1024*1024-100,error:null})
 await expect(checkStorageQuota('user',size)).resolves.toMatchObject({allowed})
})
it.each([-1,1.5,NaN,Infinity])('rejects invalid incoming size %s',async size=>{
 setup(rows())
 await expect(checkStorageQuota('user',size)).rejects.toThrow('Invalid file size')
 expect(m.rpc).not.toHaveBeenCalled()
})
