// @vitest-environment node
import {beforeEach,expect,it,vi} from 'vitest'
import {NextRequest} from 'next/server'
vi.mock('@/lib/api-auth',async original=>({...await original<typeof import('@/lib/api-auth')>(),validateApiKey:vi.fn(async()=>({success:true,userId:'user',scopes:['read:gigs','read:invoices','read:expenses']}))}))
import {validateApiKey} from '@/lib/api-auth'
vi.mock('@/lib/rate-limit',()=>({rateLimit:()=>({success:true}),rateLimitResponse:vi.fn()}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:vi.fn()}))
import {createAdminClient} from '@/lib/supabase/admin'
import {GET} from '@/app/api/v1/summary/route'
let removed=false,yearError=false
beforeEach(()=>{
 removed=false;yearError=false
 vi.mocked(createAdminClient).mockImplementation(()=>({from:(table:string)=>{
  let select='';const c:any={}
  for(const key of ['eq','is','neq','gte','lte','order','limit','in'])c[key]=vi.fn(()=>c)
  c.select=(value:string)=>{select=value;return c}
  const result=()=>{
   if(table==='company_members')return {data:removed?null:{company_id:'company'},error:null}
   if(table==='companies')return {data:{base_currency:'SEK'},error:null}
   if(select.includes('total_base'))return {data:[{total:30,currency:'EUR',total_base:null,status:'sent'},{total:50,currency:'USD',total_base:0,status:'paid'}],error:yearError?{message:'failed'}:null}
   if(select.includes('fee_base'))return {data:[{fee:12.50,currency:'EUR',fee_base:null,status:'completed'}],error:null}
   return {data:[],error:null}
  }
  c.single=c.maybeSingle=async()=>result();c.then=(resolve:any)=>Promise.resolve(result()).then(resolve);return c
 }} as never))
})
it('returns original currency totals and no misleading scalar, preserving zero',async()=>{
 const res=await GET(new NextRequest('http://localhost/api/v1/summary'));expect(res.status).toBe(200)
 const body=await res.json();const stats=body.data.stats
 expect(stats.total_invoiced).toBeNull();expect(stats.total_paid).toBe(0);expect(stats.total_fees).toBeNull()
 expect(stats.invoiced_totals).toEqual([{currency:'EUR',amount:30},{currency:'SEK',amount:0}])
 expect(stats.fee_totals).toEqual([{currency:'EUR',amount:12.5}])
})
it('denies a removed member',async()=>{removed=true;expect((await GET(new NextRequest('http://localhost/api/v1/summary'))).status).toBe(403)})
it('does not turn failed year reads into zero statistics',async()=>{yearError=true;expect((await GET(new NextRequest('http://localhost/api/v1/summary'))).status).toBe(500)})

it('rejects a key missing invoice permission before querying data',async()=>{
 vi.mocked(validateApiKey).mockResolvedValueOnce({success:true,userId:'user',keyId:'key',scopes:['read:gigs','read:expenses']})
 expect((await GET(new NextRequest('http://localhost/api/v1/summary'))).status).toBe(403)
})
