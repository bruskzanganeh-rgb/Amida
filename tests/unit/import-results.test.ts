import { expect, it } from 'vitest'
import { completedImportIds, mergeImportResults, inspectImportResults } from '@/lib/import/results'
it('excludes acknowledged success and duplicates, but leaves failures retryable',()=>{
 expect([...completedImportIds([{fileId:'saved',success:true},{fileId:'duplicate',success:false,skippedAsDuplicate:true},{fileId:'failed',success:false}])]).toEqual(['saved','duplicate'])
})
it('preserves earlier batch success while replacing failed results after retry',()=>{
 const previous=[{fileId:'first',success:true},{fileId:'second',success:false}]
 const merged=mergeImportResults(previous,[{fileId:'second',success:true}])
 expect(merged).toEqual([{fileId:'first',success:true},{fileId:'second',success:true}])
 expect(previous[1].success).toBe(false)
})

it('retains explicit acknowledgements without calling an incomplete response complete',()=>{
 const saved={fileId:'one',success:true}
 expect(inspectImportResults([saved],['one','two'])).toEqual({acknowledged:[saved],complete:false})
 expect(inspectImportResults(undefined,['one']).complete).toBe(false)
})
it('rejects duplicate, unknown and malformed acknowledgements',()=>{
 const duplicate={fileId:'one',success:true}
 expect(inspectImportResults([duplicate,duplicate],['one']).acknowledged).toEqual([])
 expect(inspectImportResults([{fileId:'other',success:true}],['one']).complete).toBe(false)
 expect(inspectImportResults([{fileId:'one',success:'yes'}] as never,['one']).complete).toBe(false)
 expect(inspectImportResults([{fileId:'one',success:true,skippedAsDuplicate:true}],['one']).complete).toBe(false)
})
it('accepts a complete response including explicit failures',()=>{
 expect(inspectImportResults([{fileId:'one',success:true},{fileId:'two',success:false}],['one','two']).complete).toBe(true)
})
