import {expect,it,vi} from 'vitest'
import {recoverReceiptSave} from '@/lib/expenses/recover-receipt-save'
function setup(data:unknown=null,error:unknown=null){const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data,error})};const remove=vi.fn().mockResolvedValue({error:null});return {q,remove,client:{from:()=>q,storage:{from:()=>({remove})}}}}
const identity={expenseId:'generated',userId:'owner',companyId:'company'}
it('recovers committed expense without removing its receipt',async()=>{const m=setup({id:'generated'});expect((await recoverReceiptSave(m.client as never,identity,'file',null)).expense).toEqual({id:'generated'});expect(m.remove).not.toHaveBeenCalled();expect(m.q.eq.mock.calls).toEqual([['id','generated'],['user_id','owner'],['company_id','company']])})
it('removes only the new upload after confirmed SQL rejection and absent row',async()=>{const m=setup();expect((await recoverReceiptSave(m.client as never,identity,'file',{code:'23503'})).cleanup).toBe('removed');expect(m.remove).toHaveBeenCalledWith(['file'])})
it.each([null,{code:'FETCH_ERROR'},{code:'23505'}])('preserves upload on ambiguous error %j',async error=>{const m=setup();expect((await recoverReceiptSave(m.client as never,identity,'file',error)).cleanup).toBe('uncertain');expect(m.remove).not.toHaveBeenCalled()})
it('preserves upload when reconciliation read fails',async()=>{const m=setup(null,{message:'offline'});await recoverReceiptSave(m.client as never,identity,'file',{code:'23503'});expect(m.remove).not.toHaveBeenCalled()})
it('reports cleanup failure',async()=>{const m=setup();m.remove.mockResolvedValue({error:{message:'offline'}} as never);expect((await recoverReceiptSave(m.client as never,identity,'file',{code:'23503'})).cleanup).toBe('failed')})

it('retains the file when recovery itself throws',async()=>{const m=setup();m.q.maybeSingle.mockRejectedValue(new Error('offline'));expect((await recoverReceiptSave(m.client as never,identity,'file',null)).cleanup).toBe('uncertain');expect(m.remove).not.toHaveBeenCalled()})
it('reports a thrown storage cleanup error without pretending removal succeeded',async()=>{const m=setup();m.remove.mockRejectedValue(new Error('offline'));expect((await recoverReceiptSave(m.client as never,identity,'file',{code:'23503'})).cleanup).toBe('failed')})

it('removes only the losing concurrent upload and returns the winning expense',async()=>{
  const winner={id:'generated',attachment_url:'https://storage/winner'};const m=setup(winner)
  const result=await recoverReceiptSave(m.client as never,identity,'loser',{code:'23505'},'https://storage/loser')
  expect(result).toEqual({expense:winner,cleanup:'removed'});expect(m.remove).toHaveBeenCalledExactlyOnceWith(['loser'])
})
it.each([
  ['https://storage/winner','23505'],
  [null,'23505'],
  ['https://storage/loser','TRANSPORT_ERROR'],
])('never removes the winning or unverified upload (%s, %s)',async(url,code)=>{
  const m=setup({id:'generated',attachment_url:'https://storage/winner'})
  expect((await recoverReceiptSave(m.client as never,identity,'file',{code},url)).cleanup).toBe('retained')
  expect(m.remove).not.toHaveBeenCalled()
})
it('keeps the successful expense even if redundant upload cleanup fails',async()=>{
  const winner={id:'generated',attachment_url:'https://storage/winner'};const m=setup(winner);m.remove.mockRejectedValue(new Error('offline'))
  expect(await recoverReceiptSave(m.client as never,identity,'loser',{code:'23505'},'https://storage/loser')).toEqual({expense:winner,cleanup:'failed'})
})
