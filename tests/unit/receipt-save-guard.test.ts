import {beforeEach,describe,it,expect,vi} from 'vitest'
const m=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),rate:vi.fn(),upload:vi.fn(),insert:vi.fn(),quota:vi.fn(),duplicate:vi.fn(),recovered:null as unknown}))
vi.mock('@/lib/supabase/server',()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:m.from})}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({rpc:m.rpc,from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:m.recovered,error:null})}),storage:{from:()=>({upload:m.upload,getPublicUrl:()=>({data:{publicUrl:'https://test.example/receipt'}})})}})}))
vi.mock('@/lib/currency/exchange',()=>({SUPPORTED_CURRENCIES:['EUR','SEK'],getRateServer:m.rate}))
vi.mock('@/lib/usage',()=>({checkStorageQuota:m.quota}))
vi.mock('@/lib/expenses/duplicate-checker',()=>({findDuplicateExpense:m.duplicate}))
import {POST} from '@/app/api/expenses/create-with-receipt/route'
import {NextRequest} from 'next/server'
let base='SEK'
function query(data:unknown){return {select(){return this},eq(){return this},is(){return this},single:async()=>({data,error:null})}}
async function save(currency='EUR',amount='30',file=false,forceSave=true,requestId?:string){const f=new FormData();for(const [k,v] of Object.entries({date:'2026-12-01',supplier:'TEST',amount,currency,amount_base:'999999',forceSave:String(forceSave)}))f.set(k,v);if(requestId)f.set('request_id',requestId);if(file)f.set('file',new Blob(['receipt'],{type:'image/png'}),'receipt.png');return POST(new NextRequest('http://localhost/api/expenses/create-with-receipt',{method:'POST',body:f}))}
beforeEach(()=>{vi.clearAllMocks();m.rpc.mockImplementation(async name=>({data:name==='begin_account_external_operation'?'operation':true,error:null}));m.duplicate.mockReturnValue({isDuplicate:false});m.recovered=null;base='SEK';m.rate.mockResolvedValue(11);m.quota.mockResolvedValue({allowed:true,limitBytes:50*1024*1024});m.upload.mockResolvedValue({error:null});m.from.mockImplementation(table=>{if(table==='company_members')return query({company_id:'company'});if(table==='companies')return query({base_currency:base});if(table==='expenses')return {insert:(data:unknown)=>{m.insert(data);return query({id:'expense'})}};throw Error(table)})})
describe('receipt server conversion',()=>{
 it('ignores forged client total and calculates using company currency',async()=>{expect((await save()).status).toBe(200);expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({amount:30,amount_base:330,company_id:'company'}));expect(m.rate).toHaveBeenCalledWith('EUR','SEK','2026-12-01')})
 it('does not upload or insert when conversion fails',async()=>{m.rate.mockRejectedValue(Error('offline'));expect((await save('EUR','30',true)).status).toBe(503);expect(m.upload).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled()})
 it.each([0,-1,NaN,Infinity])('rejects invalid rate %s',async rate=>{m.rate.mockResolvedValue(rate);expect((await save()).status).toBe(503);expect(m.insert).not.toHaveBeenCalled()})
 it('uses original zero for same currency and no external conversion',async()=>{base='EUR';expect((await save('EUR','0')).status).toBe(200);expect(m.rate).not.toHaveBeenCalled();expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({amount_base:0}))})
 it.each(['','NaN','Infinity','30bad'])('rejects malformed amount %s',async amount=>{expect((await save('EUR',amount)).status).toBe(400);expect(m.insert).not.toHaveBeenCalled()})
 it('does not create an expense when selected file fails upload',async()=>{m.upload.mockResolvedValue({error:{message:'unavailable'}});expect((await save('SEK','30',true)).status).toBe(502);expect(m.insert).not.toHaveBeenCalled()})
})

it('stops before uploading when duplicate detection cannot read existing expenses',async()=>{
 const original=m.from.getMockImplementation()!
 m.from.mockImplementation(table=>table==='expenses'?{select:()=>({eq:async()=>({data:null,error:{message:'unavailable'}})})}:original(table))
 expect((await save('SEK','30',true,false)).status).toBe(503)
 expect(m.upload).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled()
})
it('does not report success when the expense insert returns no row',async()=>{
 const original=m.from.getMockImplementation()!
 m.from.mockImplementation(table=>table==='expenses'?{insert:(data:unknown)=>{m.insert(data);return query(null)}}:original(table))
 const response=await save('SEK');expect(response.status).toBe(503)
 expect((await response.json()).success).not.toBe(true)
})

it.each([false,true])('reconciles thrown insert errors (committed: %s)',async committed=>{
 const original=m.from.getMockImplementation()!
 m.from.mockImplementation(table=>table==='expenses'?{insert:(data:unknown)=>{m.insert(data);return {select:()=>({single:async()=>{throw new Error('connection lost')}})}}}:original(table))
 m.recovered=committed?{id:'recovered-expense'}:null
 const response=await save('SEK');expect(response.status).toBe(committed?200:503)
 const body=await response.json()
 if(committed)expect(body.expense.id).toBe('recovered-expense');else expect(body.saveUncertain).toBe(true)
})

it('returns a previously saved retry without uploading, converting or inserting again',async()=>{
 m.recovered={id:'previous-expense'}
 const response=await save('EUR','30',true,true,'12345678-1234-4234-8234-123456789012')
 expect(response.status).toBe(200);expect((await response.json()).expense.id).toBe('previous-expense')
 expect(m.upload).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled();expect(m.rate).not.toHaveBeenCalled()
})
it('rejects malformed request identity before upload',async()=>{
 expect((await save('SEK','30',true,true,'invalid')).status).toBe(400)
 expect(m.upload).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled()
})

it('excludes its own concurrently committed identity but preserves other duplicate candidates',async()=>{
 const {receiptRequestId}=await import('@/lib/expenses/receipt-request-id')
 const requestId='12345678-1234-4234-8234-123456789012'
 const id=receiptRequestId(requestId,'user','company',{date:'2026-12-01',supplier:'TEST',amount:30,currency:'SEK',category:'other',notes:null,gigId:null,isPrivate:false,fileName:undefined,fileType:undefined},null)
 const own={id,date:'2026-12-01',supplier:'TEST',amount:30,category:'other'}
 const other={...own,id:'another-expense'}
 const original=m.from.getMockImplementation()!
 m.from.mockImplementation(table=>table==='expenses'?{...original(table),select:()=>({eq:async()=>({data:[own,other],error:null})})}:original(table))
 m.duplicate.mockReturnValue({isDuplicate:true,existingExpense:other,matchType:'exact'})
 const response=await save('SEK','30',false,false,requestId)
 expect(m.duplicate).toHaveBeenCalledWith({date:'2026-12-01',supplier:'TEST',amount:30},[other])
 expect((await response.json()).existingExpense.id).toBe('another-expense')
 expect(m.insert).not.toHaveBeenCalled()
})


it('records the file before upload and confirms only after saving',async()=>{
 expect((await save('SEK','30',true)).status).toBe(200)
 const calls=m.rpc.mock.calls
 expect(calls.map(c=>c[0])).toEqual(['begin_account_external_operation','reserve_operation_storage','record_account_external_file','confirm_external_receipt_upload','finish_account_external_operation'])
 expect(calls[2][1]).toEqual(expect.objectContaining({p_company_id:'company',p_bucket:'expenses',p_path:expect.stringMatching(/^receipts\/2026\//)}))
 expect(m.rpc.mock.invocationCallOrder[1]).toBeLessThan(m.upload.mock.invocationCallOrder[0])
 expect(calls[4][1].p_confirmed).toBe(true)
})
it('does not upload when the durable file reference cannot be recorded',async()=>{
 m.rpc.mockImplementation(async name=>name==='record_account_external_file'?{data:null,error:{message:'unavailable'}}:{data:name==='begin_account_external_operation'?'operation':true,error:null})
 expect((await save('SEK','30',true)).status).toBe(500)
 expect(m.upload).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled()
})
it('keeps an ambiguous upload unresolved and tells the caller',async()=>{
 m.upload.mockResolvedValue({error:{message:'response lost'}})
 const response=await save('SEK','30',true)
 expect((await response.json()).saveUncertain).toBe(true)
 expect(m.rpc.mock.calls.findLast(c=>c[0]==='finish_account_external_operation')?.[1].p_confirmed).toBe(false)
})

it('reports a thrown upload timeout as uncertain without creating an expense',async()=>{
 m.upload.mockRejectedValue(new Error('timeout'))
 const response=await save('SEK','30',true)
 expect(response.status).toBe(502);expect((await response.json()).saveUncertain).toBe(true)
 expect(m.insert).not.toHaveBeenCalled();expect(m.rpc.mock.calls.findLast(c=>c[0]==='finish_account_external_operation')?.[1].p_confirmed).toBe(false)
})

it('does not upload when another upload has reserved the remaining capacity',async()=>{
 m.rpc.mockImplementation(async name=>({data:name==='begin_account_external_operation'?'operation':name==='reserve_operation_storage'?false:true,error:null}))
 expect((await save('SEK','30',true)).status).toBe(403)
 expect(m.upload).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled()
 expect(m.rpc.mock.calls.findLast(c=>c[0]==='finish_account_external_operation')?.[1].p_confirmed).toBe(true)
})

it('keeps the operation unresolved when uploaded bytes cannot be verified',async()=>{
 m.rpc.mockImplementation(async name=>name==='confirm_external_receipt_upload'?{data:null,error:{message:'unverified'}}:{data:name==='begin_account_external_operation'?'operation':true,error:null})
 expect((await save('SEK','30',true)).status).toBe(500)
 expect(m.upload).toHaveBeenCalledTimes(1)
 expect(m.insert).not.toHaveBeenCalled()
 expect(m.rpc.mock.calls.findLast(c=>c[0]==='finish_account_external_operation')?.[1].p_confirmed).toBe(false)
})
