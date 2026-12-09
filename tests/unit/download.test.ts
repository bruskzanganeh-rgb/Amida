import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {downloadFile} from '@/lib/download'
const fetchMock=vi.fn(),create=vi.fn(),revoke=vi.fn()
let click: ReturnType<typeof vi.spyOn>
beforeEach(()=>{
 vi.stubGlobal('fetch',fetchMock)
 vi.stubGlobal('URL',Object.assign(class {},{createObjectURL:create.mockReturnValue('blob:test'),revokeObjectURL:revoke}))
 click=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{})
})
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.clearAllMocks();document.body.innerHTML=''})
it.each([403,404,500])('does not download an HTTP %i error as a file',async status=>{
 fetchMock.mockResolvedValue(new Response('error',{status}))
 await expect(downloadFile('/file','receipt.pdf')).rejects.toThrow('Could not download')
 expect(create).not.toHaveBeenCalled();expect(click).not.toHaveBeenCalled()
})
it('rejects empty success responses',async()=>{
 fetchMock.mockResolvedValue(new Response(''))
 await expect(downloadFile('/file','receipt.pdf')).rejects.toThrow('empty')
 expect(click).not.toHaveBeenCalled()
})
it('downloads valid content and cleans up the temporary link',async()=>{
 fetchMock.mockResolvedValue(new Response('file content'))
 await downloadFile('/file','receipt.pdf')
 expect(click).toHaveBeenCalledOnce();expect(revoke).toHaveBeenCalledWith('blob:test')
 expect(document.querySelector('a')).toBeNull()
})
it('cleans up even if the browser cannot initiate the download',async()=>{
 fetchMock.mockResolvedValue(new Response('file content'));click.mockImplementation(()=>{throw Error('blocked')})
 await expect(downloadFile('/file','receipt.pdf')).rejects.toThrow('blocked')
 expect(revoke).toHaveBeenCalledWith('blob:test');expect(document.querySelector('a')).toBeNull()
})
