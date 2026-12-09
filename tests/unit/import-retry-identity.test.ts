import {it,expect} from 'vitest'
import {importRetryIdentity as identity} from '@/lib/import/retry-identity'
it('keeps identity across retries and binds exact content and reviewed values',()=>{
 const a=identity('u','c','f','document',{b:2,a:1},Buffer.from('one'))
 expect(identity('u','c','f','document',{a:1,b:2},Buffer.from('one'))).toEqual(a)
 const changed=identity('u','c','f','document',{a:2,b:2},Buffer.from('one'))
 expect(changed.id).toBe(a.id);expect(changed.fingerprint).not.toBe(a.fingerprint)
 expect(identity('u','c','f','expense',{b:2,a:1},Buffer.from('one')).fingerprint).not.toBe(a.fingerprint)
 expect(identity('u','c','f','document',{b:2,a:1},Buffer.from('two')).fingerprint).not.toBe(a.fingerprint)
 for(const args of [['other','c','f'],['u','other','f'],['u','c','other']])expect(identity(...args as [string,string,string],'document',{},Buffer.from('one')).id).not.toBe(a.id)
})
