import {it,expect,vi} from 'vitest'
import {uploadPendingFiles} from '@/lib/uploads/retry-files'
it('retains failed file identities and retries only failures, even with duplicate names',async()=>{
 const first={name:'schedule.pdf',id:1}; const second={name:'schedule.pdf',id:2}; const third={name:'other.pdf',id:3}
 const upload=vi.fn(async(file:typeof first)=>{if(file.id===2)throw new Error('offline')})
 const pending=await uploadPendingFiles([first,second,third],upload)
 expect(pending).toEqual([second])
 expect(upload).toHaveBeenCalledTimes(3)
 const retry=vi.fn(async()=>{})
 expect(await uploadPendingFiles(pending,retry)).toEqual([])
 expect(retry).toHaveBeenCalledExactlyOnceWith(second)
})
it('keeps every file after a total failure',async()=>{
 const files=['one','two']
 expect(await uploadPendingFiles(files,async()=>{throw new Error('offline')})).toEqual(files)
})
