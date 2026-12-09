import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { requestAccountDeletion } from '@/lib/account-deletion-request'
const fetchMock = vi.fn()
const token = 'a'.repeat(64)
const response = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
let values: Map<string, string>
let storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void; removeItem: (key: string) => void }
beforeEach(() => {
 values = new Map(); storage = { getItem: k => values.get(k) ?? null, setItem: (k,v) => { values.set(k,v) }, removeItem: k => { values.delete(k) } }
 fetchMock.mockReset();vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())
it('persists receipt before deleting the same expected account',async()=>{
 fetchMock.mockResolvedValueOnce(response({token,userId:'user'})).mockImplementationOnce(async(_url,options)=>{
  expect(values.get('amida-deletion-receipt:user')).toBe(token);expect(options.headers['X-Amida-Account']).toBe('user')
  return response({ok:true})
 })
 expect(await requestAccountDeletion('user',storage)).toEqual({confirmed:true});expect(values.size).toBe(0)
})
it.each(['lost-response','incomplete-response'])('recovers %s after auth disappears',async mode=>{
 fetchMock.mockResolvedValueOnce(response({token,userId:'user'}))
 if(mode==='lost-response')fetchMock.mockRejectedValueOnce(new Error('network'))
 else fetchMock.mockResolvedValueOnce(response({code:'deletion_incomplete'},500))
 fetchMock.mockResolvedValueOnce(response({completed:true}))
 expect(await requestAccountDeletion('user',storage)).toEqual({confirmed:true});expect(values.size).toBe(0)
})
it('does not delete another account after session switch',async()=>{
 fetchMock.mockResolvedValueOnce(response({token,userId:'other'}))
 await expect(requestAccountDeletion('user',storage)).rejects.toThrow();expect(fetchMock).toHaveBeenCalledTimes(1)
})
it('does not delete when storage cannot retain confirmation',async()=>{
 fetchMock.mockResolvedValueOnce(response({token,userId:'user'}));storage.setItem=()=>{}
 await expect(requestAccountDeletion('user',storage)).rejects.toThrow();expect(fetchMock).toHaveBeenCalledTimes(1)
})
it('keeps receipt and never reports success after uncertain checks',async()=>{
 fetchMock.mockResolvedValueOnce(response({token,userId:'user'})).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(response({completed:false}))
 await expect(requestAccountDeletion('user',storage)).rejects.toThrow();expect(values.size).toBe(1)
})
it('confirms an existing completed receipt without another DELETE',async()=>{
 values.set('amida-deletion-receipt:user',token);fetchMock.mockResolvedValueOnce(response({completed:true}))
 expect(await requestAccountDeletion('user',storage)).toEqual({confirmed:true});expect(fetchMock).toHaveBeenCalledTimes(1)
})

it.each([false,true])('sends Apple billing acknowledgment only after explicit confirmation: %s',async confirmed=>{
 fetchMock.mockResolvedValueOnce(response({token,userId:'user'})).mockResolvedValueOnce(response({ok:true}))
 await requestAccountDeletion('user',storage,confirmed)
 expect(fetchMock.mock.calls[1][1].headers['X-Amida-Apple-Billing']).toBe(confirmed?'continues-until-cancelled':undefined)
})
