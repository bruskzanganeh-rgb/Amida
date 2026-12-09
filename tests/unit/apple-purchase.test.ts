import { beforeEach, afterEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ user: vi.fn(), purchase: vi.fn(), restore: vi.fn(), purchases: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { getUser: m.user } }) }))
vi.mock('@capgo/native-purchases', () => ({ NativePurchases: { purchaseProduct: m.purchase, restorePurchases: m.restore, getPurchases: m.purchases } }))
import { applePurchaseOutcome, purchaseApplePlan, restoreApplePlan } from '@/lib/apple-purchase'
beforeEach(() => {
 localStorage.clear()
 vi.clearAllMocks()
 m.user.mockResolvedValue({ data: { user: { id: 'account-id' } }, error: null })
 m.purchase.mockResolvedValue({ transactionId: '123' })
 vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url === '/api/iap/purchase-check' ? { allowed: true, userId: 'account-id' } : { success: true })))
})
afterEach(() => vi.unstubAllGlobals())
it('binds purchase to the authenticated account and verifies it before completing', async () => {
 await purchaseApplePlan('amida_pro_monthly')
 expect(m.purchase).toHaveBeenCalledWith({ productIdentifier: 'amida_pro_monthly', appAccountToken: 'account-id' })
 expect(fetch).toHaveBeenCalledWith('/api/iap/validate', expect.objectContaining({ body: JSON.stringify({ transactionId: '123', productId: 'amida_pro_monthly' }) }))
})
it('never starts a purchase when authentication fails', async () => {
 m.user.mockResolvedValue({ data: { user: null }, error: new Error() })
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('Sign in')
 expect(m.purchase).not.toHaveBeenCalled()
})
it.each([Response.json({}, {status:500}), Response.json({success:false}), new Response('invalid')])('does not report success without server confirmation', async response => {
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({ allowed: true, userId: 'account-id' })).mockResolvedValueOnce(Response.json({allowed:true,userId:'account-id'})).mockResolvedValueOnce(response)
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('could not be verified')
})
it('does not validate a cancelled StoreKit purchase', async () => {
 m.purchase.mockRejectedValue(new Error('Cancelled'))
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('Cancelled')
 expect(fetch).not.toHaveBeenCalledWith('/api/iap/validate', expect.anything())
})

it('restores and then independently confirms the newest active account purchase', async () => {
 m.purchases.mockResolvedValue({purchases:[
  {transactionId:'old',productIdentifier:'amida_pro_monthly',appAccountToken:'account-id',purchaseDate:'2025-01-01',expirationDate:'2099-01-01'},
  {transactionId:'new',productIdentifier:'amida_team_monthly',appAccountToken:'account-id',purchaseDate:'2026-01-01',expirationDate:'2099-01-01'},
 ]})
 await restoreApplePlan()
 expect(m.restore).toHaveBeenCalledOnce()
 expect(m.purchases).toHaveBeenCalledWith()
 expect(fetch).toHaveBeenCalledWith('/api/iap/validate',expect.objectContaining({body:JSON.stringify({transactionId:'new',productId:'amida_team_monthly'})}))
})
it.each([
 {appAccountToken:'another-account'}, {appAccountToken:''}, {purchaseDate:'invalid'},
 {revocationDate:'2026-01-01'}, {productIdentifier:'unrelated'},
])('does not restore an unrelated or revoked entitlement: %j', async patch => {
 m.purchases.mockResolvedValue({purchases:[{transactionId:'123',productIdentifier:'amida_pro_monthly',appAccountToken:'account-id',purchaseDate:'2025-01-01',expirationDate:'2099-01-01',...patch}]})
 await expect(restoreApplePlan()).rejects.toThrow('No active purchase')
 expect(fetch).not.toHaveBeenCalled()
})
it('does not report restore success when server confirmation fails', async () => {
 m.purchases.mockResolvedValue({purchases:[{transactionId:'123',productIdentifier:'amida_pro_monthly',appAccountToken:'account-id',purchaseDate:'2025-01-01',expirationDate:'2099-01-01'}]})
 vi.mocked(fetch).mockResolvedValue(Response.json({success:false},{status:500}))
 await expect(restoreApplePlan()).rejects.toThrow('could not be verified')
})

const legacy=(id='123')=>({transactionId:id,productIdentifier:'amida_pro_monthly',appAccountToken:null,purchaseDate:'2025-01-01',expirationDate:'2099-01-01'})
it('restores a tokenless purchase only after server confirmation',async()=>{
 m.purchases.mockResolvedValue({purchases:[legacy()]})
 await restoreApplePlan()
 expect(fetch).toHaveBeenCalledOnce()
 expect(fetch).toHaveBeenCalledWith('/api/iap/validate',expect.objectContaining({body:JSON.stringify({transactionId:'123',productId:'amida_pro_monthly'})}))
})
it('skips only a definitively unlinked historical purchase and checks the next one',async()=>{
 m.purchases.mockResolvedValue({purchases:[{...legacy('456'),purchaseDate:'2026-01-01'},legacy()]})
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({code:'legacy_purchase_not_linked'},{status:409})).mockResolvedValueOnce(Response.json({success:true}))
 await restoreApplePlan()
 expect(fetch).toHaveBeenCalledTimes(2)
 expect(JSON.parse(vi.mocked(fetch).mock.calls[1][1]!.body as string).transactionId).toBe('123')
})
it('does not report success when all legacy purchases are unlinked',async()=>{
 m.purchases.mockResolvedValue({purchases:[legacy()]})
 vi.mocked(fetch).mockResolvedValue(Response.json({code:'legacy_purchase_not_linked'},{status:409}))
 await expect(restoreApplePlan()).rejects.toThrow('No active purchase')
})
it.each([
 Response.json({code:'newer_subscription_state'},{status:409}),
 Response.json({code:'legacy_purchase_not_linked'},{status:500}),
 Response.json({},{status:500}),
 new Response('broken',{status:502}),
])('does not try another purchase after an uncertain or non-ownership failure',async response=>{
 m.purchases.mockResolvedValue({purchases:[legacy('456'),legacy()]})
 vi.mocked(fetch).mockResolvedValue(response)
 await expect(restoreApplePlan()).rejects.toThrow('could not be verified')
 expect(fetch).toHaveBeenCalledOnce()
})
it('stops after transport failure without trying older purchases',async()=>{
 m.purchases.mockResolvedValue({purchases:[legacy('456'),legacy()]})
 vi.mocked(fetch).mockRejectedValue(new Error('Network unavailable'))
 await expect(restoreApplePlan()).rejects.toThrow('Network unavailable')
 expect(fetch).toHaveBeenCalledOnce()
})

it('lets the server verify grace after the paid period has expired',async()=>{
 m.purchases.mockResolvedValue({purchases:[{...legacy(),expirationDate:'2020-01-01'}]})
 await restoreApplePlan();expect(fetch).toHaveBeenCalledOnce()
})
it('continues past a definitively inactive subscription to another purchase',async()=>{
 m.purchases.mockResolvedValue({purchases:[legacy('456'),legacy()]})
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({code:'apple_subscription_not_active'},{status:409})).mockResolvedValueOnce(Response.json({success:true}))
 await restoreApplePlan();expect(fetch).toHaveBeenCalledTimes(2)
})
it('never confirms a new purchase after explicit inactive response',async()=>{
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({ allowed:true, userId:'account-id' })).mockResolvedValueOnce(Response.json({allowed:true,userId:'account-id'})).mockResolvedValueOnce(Response.json({code:'apple_subscription_not_active'},{status:409}))
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('not currently active')
})

it.each([
 Response.json({ error: 'Manage your web subscription' }, { status: 409 }),
 Response.json({ allowed: true, userId: 'other-user' }),
 new Response('unavailable', { status: 503 }),
])('keeps the native purchase sheet closed until the billing check succeeds', async response => {
 vi.mocked(fetch).mockResolvedValueOnce(response)
 await expect(purchaseApplePlan('amida_team_monthly')).rejects.toThrow()
 expect(m.purchase).not.toHaveBeenCalled()
})

it('releases a definite user cancellation, but retains an Apple approval still pending', async () => {
 m.purchase.mockRejectedValueOnce(new Error('User cancelled'))
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('User cancelled')
 expect(fetch).toHaveBeenCalledWith('/api/iap/purchase-check', expect.objectContaining({ method:'DELETE' }))
 vi.mocked(fetch).mockClear()
 m.purchase.mockRejectedValueOnce(new Error('Transaction pending'))
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('pending')
 expect(fetch).not.toHaveBeenCalledWith('/api/iap/purchase-check', expect.objectContaining({ method:'DELETE' }))
})

it('retries confirmed cancellation cleanup before starting another checkout', async () => {
 m.purchase.mockRejectedValueOnce(new Error('User cancelled'))
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({allowed:true,userId:'account-id'})).mockResolvedValueOnce(Response.json({allowed:true,userId:'account-id'}))
   .mockResolvedValueOnce(new Response(null,{status:503}))
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('finish')
 vi.mocked(fetch).mockClear()
 await purchaseApplePlan('amida_pro_monthly')
 expect(vi.mocked(fetch).mock.calls[0][1]?.method).toBe('DELETE')
 expect(vi.mocked(fetch).mock.calls[1][1]?.method).toBe('POST')
})

it('keeps StoreKit closed when the prepared checkout expires before activation', async () => {
 vi.mocked(fetch).mockResolvedValueOnce(Response.json({allowed:true,userId:'account-id'}))
   .mockResolvedValueOnce(Response.json({allowed:false},{status:409}))
 await expect(purchaseApplePlan('amida_pro_monthly')).rejects.toThrow('expired')
 expect(m.purchase).not.toHaveBeenCalled()
 expect(vi.mocked(fetch).mock.calls.map(([,init]) => init?.method)).toEqual(['POST','POST','DELETE'])
})

it('reclaims a previous unopened sheet only under the same-device checkout lock', async () => {
 const key='amida-apple-unopened-account-id'
 localStorage.setItem(key,'closed-app-attempt')
 const request=vi.fn((_name,_options,fn)=>fn({}))
 Object.defineProperty(navigator,'locks',{value:{request}, configurable:true})
 try {
   await purchaseApplePlan('amida_pro_monthly')
   expect(request).toHaveBeenCalledOnce()
   expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({
     method:'DELETE',headers:{'X-Purchase-Attempt':'closed-app-attempt'},
   })
   expect(localStorage.getItem(key)).toBeNull()
 } finally { Reflect.deleteProperty(navigator,'locks') }
})

it('recognizes native pending and cancelled responses without hiding other errors', () => {
 expect(applePurchaseOutcome({message:'Transaction pending'})).toBe('pending')
 expect(applePurchaseOutcome({message:'User cancelled'})).toBe('cancelled')
 expect(applePurchaseOutcome(new Error('Could not cancel the reservation'))).toBe('error')
})
