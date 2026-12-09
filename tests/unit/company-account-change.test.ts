import {renderHook,waitFor,act,cleanup} from '@testing-library/react'
import {SWRConfig} from 'swr'
import {createElement,type ReactNode} from 'react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({listener:null as null|((event:string,session:{user:{id:string}}|null)=>void),user:'owner',membership:vi.fn(),company:vi.fn(),fetch:vi.fn(),unsubscribe:vi.fn()}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({auth:{getUser:async()=>({data:{user:{id:m.user}}}),onAuthStateChange:(fn:typeof m.listener)=>{m.listener=fn;return{data:{subscription:{unsubscribe:m.unsubscribe}}}}},from:(table:string)=>({select(){return this},eq(){return this},is(){return this},maybeSingle:m.membership,single:table==='companies'?m.company:m.membership})})}))
import {useCompany} from '@/lib/hooks/use-company'
const wrapper=({children}:{children:ReactNode})=>createElement(SWRConfig,{value:{provider:()=>new Map(),shouldRetryOnError:false}},children)
beforeEach(()=>{m.user='owner';m.membership.mockImplementation(async()=>({data:{company_id:m.user,role:m.user==='owner'?'owner':'member'},error:null}));m.company.mockImplementation(async()=>({data:{id:m.user,company_name:m.user},error:null}));m.fetch.mockImplementation(async()=>new Response(JSON.stringify({members:[{company_id:m.user,user_id:m.user}]})));vi.stubGlobal('fetch',m.fetch)})
afterEach(()=>{cleanup();vi.clearAllMocks();vi.unstubAllGlobals()})
it('clears company and owner role immediately on account switch and logout',async()=>{
 const {result}=renderHook(()=>useCompany(),{wrapper})
 act(()=>m.listener?.('INITIAL_SESSION',{user:{id:'owner'}}))
 await waitFor(()=>expect(result.current.companyId).toBe('owner'))
 act(()=>{m.user='member';m.listener?.('SIGNED_IN',{user:{id:'member'}})})
 expect(result.current.companyId).toBeNull();expect(result.current.isOwner).toBe(false)
 await waitFor(()=>expect(result.current.companyId).toBe('member'))
 act(()=>m.listener?.('SIGNED_OUT',null))
 expect(result.current.companyId).toBeNull();expect(result.current.members).toEqual([])
})
it('exposes read errors instead of claiming there is no company',async()=>{
 m.membership.mockResolvedValue({data:null,error:{message:'offline'}})
 const {result}=renderHook(()=>useCompany(),{wrapper});act(()=>m.listener?.('INITIAL_SESSION',{user:{id:'owner'}}))
 await waitFor(()=>expect(result.current.error).toBeTruthy())
 expect(result.current.loading).toBe(false)
})
it('rejects members returned for a different company',async()=>{
 m.fetch.mockResolvedValue(new Response(JSON.stringify({members:[{company_id:'different'}]})))
 const {result}=renderHook(()=>useCompany(),{wrapper});act(()=>m.listener?.('INITIAL_SESSION',{user:{id:'owner'}}))
 await waitFor(()=>expect(result.current.error).toBeTruthy());expect(result.current.members).toEqual([])
})
it('keeps a late old-company response out of the new account',async()=>{
 let resolveOld!:(value:unknown)=>void
 const old=new Promise(resolve=>{resolveOld=resolve})
 m.company.mockReturnValueOnce(old).mockResolvedValue({data:{id:'member',company_name:'member'},error:null})
 const {result}=renderHook(()=>useCompany(),{wrapper});act(()=>m.listener?.('INITIAL_SESSION',{user:{id:'owner'}}))
 await waitFor(()=>expect(m.company).toHaveBeenCalledOnce())
 act(()=>{m.user='member';m.listener?.('SIGNED_IN',{user:{id:'member'}})})
 await waitFor(()=>expect(result.current.companyId).toBe('member'))
 await act(async()=>{resolveOld({data:{id:'owner',company_name:'owner'},error:null});await old})
 expect(result.current.companyId).toBe('member');expect(result.current.isOwner).toBe(false)
})

it('reloads the current company after confirmed account changes without switching accounts',async()=>{
 const {result}=renderHook(()=>useCompany(),{wrapper});act(()=>m.listener?.('INITIAL_SESSION',{user:{id:'owner'}}))
 await waitFor(()=>expect(result.current.company?.company_name).toBe('owner'))
 m.company.mockResolvedValue({data:{id:'owner',company_name:'Updated ensemble'},error:null})
 act(()=>window.dispatchEvent(new Event('amida:account-data-changed')))
 await waitFor(()=>expect(result.current.company?.company_name).toBe('Updated ensemble'))
 expect(result.current.companyId).toBe('owner')
})
