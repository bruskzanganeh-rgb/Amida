import {it,expect} from 'vitest'
import {confirmedAccountDeletion,accountDeletionResult} from '@/lib/account-deletion'
it.each(['null','{}','{"ok":false}','{"ok":"true"}','<html>login</html>',''])('does not confirm deletion from ambiguous200 body %s',async body=>{
 expect(await confirmedAccountDeletion(new Response(body,{status:200}))).toBe(false)
})
it('rejects failure status even with success body',async()=>{
 expect(await confirmedAccountDeletion(new Response('{"ok":true}',{status:500}))).toBe(false)
})
it('accepts explicit successful confirmation only',async()=>{
 expect(await confirmedAccountDeletion(new Response('{"ok":true}',{status:200}))).toBe(true)
})

it.each([['billing_verification_required','billing'],['company_ownership_required','ownership'],['shared_data_review_required','shared-data']])('reports preflight reason %s without successful deletion',async(code,reason)=>{
 expect(await accountDeletionResult(new Response(JSON.stringify({code}),{status:409}))).toEqual({confirmed:false,reason})
 expect(await accountDeletionResult(new Response(JSON.stringify({code}),{status:500}))).toEqual({confirmed:false})
})

it.each([[409,'deletion_in_progress','in-progress'],[500,'deletion_incomplete','incomplete']])('reports recoverable state %s %s',async(status,code,reason)=>{
 expect(await accountDeletionResult(new Response(JSON.stringify({code}),{status:Number(status)}))).toEqual({confirmed:false,reason})
})
