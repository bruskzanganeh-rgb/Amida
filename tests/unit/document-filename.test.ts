import {describe,it,expect} from 'vitest'
import {documentFilename} from '@/lib/import/document-filename'
describe('reviewed document filenames',()=>{
 it.each([
  ['Concert agreement','scan.pdf','Concert agreement.pdf'],
  ['Avtal 2026.12','scan.pdf','Avtal 2026.12.pdf'],
  ['Concert.PDF','scan.pdf','Concert.PDF'],
  ['Receipt.pdf','photo.png','Receipt.png'],
  ['','photo.jpeg','photo.jpeg'],
  [undefined,'photo.webp','photo.webp'],
  [' Notes ','scan.PDF','Notes.PDF'],
 ])('preserves upload format for %s',(name,original,expected)=>expect(documentFilename(name,original)).toBe(expected))
})
