import { createElement as h, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import useSWR from 'swr'
const m = vi.hoisted(() => ({ listener: null as null | ((event: string, session: {user:{id:string}} | null) => void) }))
vi.mock('@/lib/supabase/client', () => ({createClient: () => ({auth:{onAuthStateChange: (listener: typeof m.listener) => {m.listener=listener;return {data:{subscription:{unsubscribe:vi.fn()}}}}}})}))
import { AccountDataBoundary } from '@/components/account-data-boundary'
afterEach(cleanup)
const account=(id:string|null,event='SIGNED_IN')=>act(()=>m.listener?.(event,id?{user:{id}}:null))
it('isolates shared gig and invoice cache keys and open forms across account switches', async () => {
 let finishOld!: (value:string)=>void
 const gigs=vi.fn().mockImplementationOnce(()=>new Promise<string>(resolve=>{finishOld=resolve})).mockResolvedValueOnce('Member gig').mockResolvedValueOnce('Fresh owner gig')
 const invoices=vi.fn().mockResolvedValueOnce('Owner invoice').mockResolvedValueOnce('Member invoice').mockResolvedValueOnce('Fresh owner invoice')
 function Workspace(){
  const {data:gig}=useSWR('gigs-full',gigs)
  const {data:invoice}=useSWR(['invoices-with-reminders',false,''],invoices)
  const [draft,setDraft]=useState('')
  return h('div',null,h('p',null,gig),h('p',null,invoice),h('input',{'aria-label':'Draft',value:draft,onChange:(e:any)=>setDraft(e.target.value)}))
 }
 render(h(AccountDataBoundary,{fallback:h('p',null,'Waiting'),children:h(Workspace)}))
 expect(gigs).not.toHaveBeenCalled()
 account('owner','INITIAL_SESSION')
 await screen.findByText('Owner invoice')
 fireEvent.change(screen.getByLabelText('Draft'),{target:{value:'Owner unsaved draft'}})
 account('owner','TOKEN_REFRESHED')
 expect((screen.getByLabelText('Draft') as HTMLInputElement).value).toBe('Owner unsaved draft')
 account('member')
 expect(screen.queryByText('Owner invoice')).toBeNull()
 expect((screen.getByLabelText('Draft') as HTMLInputElement).value).toBe('')
 await screen.findByText('Member gig');await screen.findByText('Member invoice')
 await act(async()=>finishOld('Late owner gig'))
 expect(screen.queryByText('Late owner gig')).toBeNull()
 account(null,'SIGNED_OUT')
 expect(screen.queryByText('Member invoice')).toBeNull()
 expect(screen.queryByLabelText('Draft')).toBeNull()
 account('owner')
 await screen.findByText('Fresh owner invoice');await screen.findByText('Fresh owner gig')
 await waitFor(()=>expect(gigs).toHaveBeenCalledTimes(3))
})
it('starts fresh even when sign-out and sign-in to the same user are batched together', async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce('Previous session').mockResolvedValueOnce('New session')
 function Data(){const {data}=useSWR('same-key',fetcher);return h('p',null,data)}
 render(h(AccountDataBoundary,{fallback:h('p',null,'Waiting'),children:h(Data)}))
 account('owner');await screen.findByText('Previous session')
 act(()=>{m.listener?.('SIGNED_OUT',null);m.listener?.('SIGNED_IN',{user:{id:'owner'}})})
 expect(screen.queryByText('Previous session')).toBeNull()
 await screen.findByText('New session')
 expect(fetcher).toHaveBeenCalledTimes(2)
})
