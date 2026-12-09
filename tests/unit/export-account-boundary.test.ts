import { createElement as h } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import useSWR from 'swr'
const m = vi.hoisted(() => ({ listener: null as null | ((event: string, session: {user:{id:string}} | null) => void), unsubscribe: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({createClient: () => ({auth:{onAuthStateChange: (listener: typeof m.listener) => {m.listener=listener;return {data:{subscription:{unsubscribe:m.unsubscribe}}}}}})}))
import { ExportAccountBoundary } from '@/components/documents/export-account-boundary'
afterEach(cleanup)
it('keeps late reads and cached totals out of the next account, including sign-out and return', async () => {
 let resolveOld!: (value:string) => void
 const fetcher=vi.fn().mockImplementationOnce(()=>new Promise<string>(resolve=>{resolveOld=resolve})).mockResolvedValueOnce('Member totals').mockResolvedValueOnce('Fresh owner totals')
 function Summary(){const {data}=useSWR('export-summary',fetcher);return h('p',null,data || 'Loading data')}
 render(h(ExportAccountBoundary,{fallback:h('p',null,'Waiting for account'),children:h(Summary)}))
 expect(fetcher).not.toHaveBeenCalled()
 act(()=>m.listener?.('INITIAL_SESSION',{user:{id:'owner'}}))
 await waitFor(()=>expect(fetcher).toHaveBeenCalledTimes(1))
 act(()=>m.listener?.('SIGNED_IN',{user:{id:'member'}}))
 await screen.findByText('Member totals')
 await act(async()=>resolveOld('Old owner totals'))
 expect(screen.queryByText('Old owner totals')).toBeNull()
 act(()=>m.listener?.('TOKEN_REFRESHED',{user:{id:'member'}}))
 expect(screen.getByText('Member totals')).toBeTruthy()
 act(()=>m.listener?.('SIGNED_OUT',null))
 expect(screen.queryByText('Member totals')).toBeNull()
 act(()=>m.listener?.('SIGNED_IN',{user:{id:'owner'}}))
 await screen.findByText('Fresh owner totals')
})
