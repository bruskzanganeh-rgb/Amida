import {act,renderHook,waitFor} from '@testing-library/react'
import {beforeEach,expect,it,vi} from 'vitest'
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({auth:{getUser:async()=>({data:{user:{id:actor}}})}})}))
import {useMailRequest} from '@/lib/invoices/use-mail-request'
let actor='owner'
beforeEach(()=>{localStorage.clear();actor='owner'})
it('persists review for the same request, reopens it and clears it after recovery',async()=>{
 const {result,rerender}=renderHook(({open})=>useMailRequest(open,'invoice','invoice'),{initialProps:{open:true}})
 await waitFor(()=>expect(result.current.ready).toBe(true))
 let id='';act(()=>{id=result.current.begin().requestId});act(()=>result.current.markReview(id))
 expect(result.current.reviewId).toBe(id)
 rerender({open:false});rerender({open:true})
 await waitFor(()=>expect(result.current.reviewId).toBe(id))
 let replay='';act(()=>{replay=result.current.begin().requestId});expect(replay).toBe(id)
 act(()=>result.current.clear(id));expect(result.current.reviewId).toBeNull();expect(result.current.pending).toBe(false)
 expect(localStorage.getItem('amida-mail:owner:invoice:invoice:review')).toBeNull()
})
it('does not expose another account review after reopening',async()=>{
 const {result,rerender}=renderHook(({open})=>useMailRequest(open,'invoice','invoice'),{initialProps:{open:true}})
 await waitFor(()=>expect(result.current.ready).toBe(true))
 act(()=>{const id=result.current.begin().requestId;result.current.markReview(id)})
 rerender({open:false});actor='member';rerender({open:true})
 await waitFor(()=>expect(result.current.ready).toBe(true));expect(result.current.reviewId).toBeNull();expect(result.current.pending).toBe(false)
})
it('ignores a stale review marker that belongs to a different attempt',async()=>{
 localStorage.setItem('amida-mail:owner:invoice:invoice','current');localStorage.setItem('amida-mail:owner:invoice:invoice:review','old')
 const {result}=renderHook(()=>useMailRequest(true,'invoice','invoice'))
 await waitFor(()=>expect(result.current.ready).toBe(true));expect(result.current.pending).toBe(true);expect(result.current.reviewId).toBeNull()
 act(()=>result.current.markReview('old'));expect(result.current.reviewId).toBeNull()
})
