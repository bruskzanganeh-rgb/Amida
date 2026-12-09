import { renderHook, waitFor, act, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
const m=vi.hoisted(()=>({listener: null as null | ((event:string)=>void),getSession:vi.fn(),from:vi.fn()}))
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({auth:{getSession:m.getSession,onAuthStateChange:(fn:(event:string)=>void)=>{m.listener=fn;return{data:{subscription:{unsubscribe:vi.fn()}}}}},from:m.from})}))
import { useSponsor } from '@/lib/hooks/use-sponsor'
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
it('ignores a previous account response arriving after account change',async()=>{
 let finishOld!: (response:Response)=>void
 const old=new Promise<Response>(resolve=>{finishOld=resolve})
 m.getSession.mockResolvedValue({data:{session:{user:{id:'first'}}}})
 const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:null,error:null})}
 m.from.mockReturnValue(q)
 const fetcher=vi.fn().mockReturnValueOnce(old).mockResolvedValue(new Response('{"plan":"team"}'))
 vi.stubGlobal('fetch',fetcher)
 const {result}=renderHook(()=>useSponsor())
 await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
 m.getSession.mockResolvedValue({data:{session:{user:{id:'second'}}}})
 act(()=>m.listener?.('SIGNED_IN'))
 await waitFor(()=>expect(result.current.plan).toBe('team'))
 await act(async()=>{finishOld(new Response('{"plan":"free"}'));await old})
 expect(result.current.plan).toBe('team')
 expect(result.current.sponsor).toBeNull()
})
