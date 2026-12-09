import {expect,it} from 'vitest'
import {confirmedWrite} from '@/lib/confirmed-write'
it.each([null,{},[],{id:'another'},{user_id:'expected'}])('rejects missing or wrong confirmation %j',async data=>{
 expect(await confirmedWrite(async()=>({data,error:null}),'id','expected')).toBe(false)
})
it('rejects a database error even with matching data',async()=>{
 expect(await confirmedWrite(async()=>({data:{id:'expected'},error:{message:'failure'}}),'id','expected')).toBe(false)
})
it('handles rejected and synchronous transport failures',async()=>{
 expect(await confirmedWrite(()=>Promise.reject(Error('offline')),'id','expected')).toBe(false)
 expect(await confirmedWrite(()=>{throw Error('offline')},'id','expected')).toBe(false)
})
it('accepts only the requested returned row',async()=>{
 expect(await confirmedWrite(async()=>({data:{id:'expected'},error:null}),'id','expected')).toBe(true)
 expect(await confirmedWrite(async()=>({data:{user_id:'expected'},error:null}),'user_id','expected')).toBe(true)
})
