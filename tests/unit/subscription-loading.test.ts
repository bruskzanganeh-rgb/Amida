import { renderHook, waitFor, cleanup, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({
  client: {
    from: vi.fn(),
    auth: { onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) },
  },
}))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => m.client }))
import { useSubscription } from '@/lib/hooks/use-subscription'
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('does not grant unlimited actions while requests are pending', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  )
  const { result } = renderHook(() => useSubscription())
  expect(result.current.loading).toBe(true)
  expect(result.current.canCreateInvoice).toBe(false)
  expect(result.current.canScanReceipt).toBe(false)
  expect(result.current.canSendEmail).toBe(false)
})
it('finishes loading with an error and denied actions on HTTP failure', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(() => Promise.resolve(new Response('{}', { status: 503 }))),
  )
  const { result } = renderHook(() => useSubscription())
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.loadError).toBe(true)
  expect(result.current.limits.invoices).toBe(0)
  expect(result.current.canCreateInvoice).toBe(false)
  expect(result.current.canScanReceipt).toBe(false)
  expect(result.current.canSendEmail).toBe(false)
})

it('revalidates server plan after account data changes and cleans up listener on unmount', async () => {
 let plan = 'free'
 const tier = {invoiceLimit:3,receiptScanLimit:5,emailSendLimit:5,storageMb:50,priceMonthly:0,priceYearly:0,features:[]}
 const chain:any={select:()=>chain,eq:()=>chain,maybeSingle:async()=>({data:null,error:null})}
 m.client.from.mockReturnValue(chain)
 const fetcher=vi.fn(async (url:string)=>new Response(JSON.stringify(url==='/api/subscription'?{plan,subscription:null}:url==='/api/config/tiers'?{free:tier,pro:tier,team:tier}:{})))
 vi.stubGlobal('fetch',fetcher)
 const {result,unmount}=renderHook(()=>useSubscription())
 await waitFor(()=>expect(result.current.loading).toBe(false))
 expect(result.current.plan).toBe('free')
 plan='team'
 act(()=>window.dispatchEvent(new Event('amida:account-data-changed')))
 expect(result.current.loading).toBe(true)
 await waitFor(()=>expect(result.current.plan).toBe('team'))
 await waitFor(()=>expect(result.current.loading).toBe(false))
 unmount();const count=fetcher.mock.calls.length
 act(()=>window.dispatchEvent(new Event('amida:account-data-changed')))
 expect(fetcher.mock.calls.length).toBe(count)
})
