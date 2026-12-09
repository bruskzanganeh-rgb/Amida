import {beforeEach,describe,it,expect,vi} from 'vitest'
const m=vi.hoisted(()=>({from:vi.fn(),rate:vi.fn(),update:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:m.from})}))
vi.mock('@/lib/currency/exchange',()=>({SUPPORTED_CURRENCIES:['EUR','SEK'],getRateServer:m.rate}))
import {PATCH} from '@/app/api/expenses/[id]/route'
import {NextRequest} from 'next/server'
function query(data:unknown){const q:Record<string,unknown>={};for(const key of ['select','eq'])q[key]=()=>q;q.single=async()=>({data,error:null});q.update=(value:unknown)=>{m.update(value);return q};return q}
async function patch(body:unknown){return PATCH(new NextRequest('http://localhost/api/expenses/test',{method:'PATCH',body:JSON.stringify(body)}),{params:Promise.resolve({id:'test'})})}
beforeEach(()=>{vi.clearAllMocks();m.rate.mockResolvedValue(11);m.from.mockImplementation(table=>query(table==='companies'?{base_currency:'SEK'}:{amount:30,currency:'EUR',date:'2026-12-01',company_id:'company'}))})
describe('expense patch conversion',()=>{
 it('recomputes changed amount and ignores forged base total',async()=>{expect((await patch({amount:40,amount_base:999})).status).toBe(200);expect(m.update).toHaveBeenCalledWith({amount:40,amount_base:440});expect(m.rate).toHaveBeenCalledWith('EUR','SEK','2026-12-01')})
 it('does not write changed amount if rate unavailable',async()=>{m.rate.mockRejectedValue(Error('offline'));expect((await patch({amount:40})).status).toBe(503);expect(m.update).not.toHaveBeenCalled()})
 it('uses changed currency and date',async()=>{m.rate.mockResolvedValue(1);expect((await patch({currency:'SEK',date:'2026-12-02'})).status).toBe(200);expect(m.rate).toHaveBeenCalledWith('SEK','SEK','2026-12-02');expect(m.update).toHaveBeenCalledWith(expect.objectContaining({amount_base:30}))})
 it('keeps saved conversion when only a note changes',async()=>{expect((await patch({notes:'New note'})).status).toBe(200);expect(m.rate).not.toHaveBeenCalled();expect(m.update).toHaveBeenCalledWith({notes:'New note'})})
 it('does not revalue unchanged financial fields or accept forged base-only correction',async()=>{expect((await patch({amount:30,currency:'EUR',date:'2026-12-01',amount_base:999,notes:'New note'})).status).toBe(200);expect(m.rate).not.toHaveBeenCalled();expect(m.update).toHaveBeenCalledWith({amount:30,currency:'EUR',date:'2026-12-01',notes:'New note'})})
 it('rejects unknown currency',async()=>{expect((await patch({currency:'UNKNOWN'})).status).toBe(400);expect(m.update).not.toHaveBeenCalled()})
})
