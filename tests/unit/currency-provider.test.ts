import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest'
import {fetchProviderRate} from '@/lib/currency/provider'
const fetchMock=vi.fn()
beforeEach(()=>{vi.stubGlobal('fetch',fetchMock);fetchMock.mockReset();vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-04T12:00:00Z'))})
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})
describe('shared currency provider',()=>{
 it('caps future dates at today',async()=>{fetchMock.mockResolvedValue({ok:true,json:async()=>({rates:{SEK:11}})});expect(await fetchProviderRate('EUR','SEK','2027-01-01')).toBe(11);expect(fetchMock.mock.calls[0][0]).toContain('/2026-12-04?')})
 it('walks back across month boundaries on missing publication',async()=>{fetchMock.mockResolvedValueOnce({ok:false,statusText:'Not Found'}).mockResolvedValueOnce({ok:true,json:async()=>({rates:{SEK:10}})});expect(await fetchProviderRate('EUR','SEK','2026-12-01')).toBe(10);expect(fetchMock.mock.calls[1][0]).toContain('/2026-11-30?')})
 it.each([0,-1,NaN,Infinity,'11',null])('rejects invalid provider rate %s with bounded retries',async rate=>{fetchMock.mockResolvedValue({ok:true,json:async()=>({rates:{SEK:rate}})});await expect(fetchProviderRate('EUR','SEK','2026-12-01')).rejects.toThrow('Invalid exchange rate');expect(fetchMock).toHaveBeenCalledTimes(7)})
 it('rejects impossible dates before requesting',async()=>{await expect(fetchProviderRate('EUR','SEK','2026-02-31')).rejects.toThrow('Invalid exchange rate date');expect(fetchMock).not.toHaveBeenCalled()})
})
