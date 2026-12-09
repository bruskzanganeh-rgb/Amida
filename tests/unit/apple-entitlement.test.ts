import { expect, it } from 'vitest'
import { appleEntitlement } from '@/lib/apple-entitlement'
const now=100000
const transaction={originalTransactionId:'100',productId:'amida_pro_monthly',signedDate:90000,purchaseDate:1000,expiresDate:99000}
const renewal={originalTransactionId:'100',gracePeriodExpiresDate:200000}
it('retains configured grace access despite expired paid transaction',()=>{
 expect(appleEntitlement({status:4,transaction,renewal},now)).toEqual({plan:'pro',status:'active',accessUntil:200000})
})
it('does not grant access for ordinary billing retry even with a historical grace date',()=>{
 expect(appleEntitlement({status:3,transaction,renewal},now)).toEqual({plan:'pro',status:'past_due',accessUntil:null})
})
it.each([undefined,0,99999,100000,NaN,Infinity])('rejects missing or expired grace deadline %s',end=>{
 expect(()=>appleEntitlement({status:4,transaction,renewal:{...renewal,gracePeriodExpiresDate:end}},now)).toThrow()
})
it('uses paid expiry after renewal recovery, not previous grace date',()=>{
 expect(appleEntitlement({status:1,transaction:{...transaction,expiresDate:300000},renewal},now).accessUntil).toBe(300000)
})
it.each([2,5])('revoked or expired status removes access %s',status=>{
 expect(appleEntitlement({status,transaction,renewal},now)).toEqual({plan:'free',status:'canceled',accessUntil:null})
})
it.each([{revocationDate:2},{productId:'unknown'},{originalTransactionId:'other'},{purchaseDate:undefined},{signedDate:undefined}])('rejects invalid grace identity %j',patch=>{
 expect(()=>appleEntitlement({status:4,transaction:{...transaction,...patch},renewal},now)).toThrow()
})
it('does not infer grace from transaction expiry without signed renewal info',()=>{
 expect(()=>appleEntitlement({status:4,transaction:{...transaction,expiresDate:300000},renewal:null},now)).toThrow()
})
