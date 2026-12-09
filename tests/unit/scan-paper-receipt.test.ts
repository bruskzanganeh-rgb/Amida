import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentScanner } from '@capgo/capacitor-document-scanner'
import { PDFDocument } from 'pdf-lib'
import { scanReceipt } from '@/lib/upload/scan-receipt'
import { MAX_FILE_SIZE } from '@/lib/upload/file-validation'

vi.mock('@capgo/capacitor-document-scanner', () => ({
  DocumentScanner: { scanDocument: vi.fn() },
  ResponseType: { Base64: 'base64' },
}))
function sendResult(result: Record<string, unknown>) {
  vi.mocked(DocumentScanner.scanDocument).mockResolvedValue(result as Awaited<ReturnType<typeof DocumentScanner.scanDocument>>)
}
function read(file: File) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = reject
    reader.readAsArrayBuffer(file)
  })
}
describe('iPhone receipt capture', () => {
  beforeEach(() => vi.clearAllMocks())
  it('keeps cancellation separate from an invalid capture', async () => {
    sendResult({ status: 'cancel' })
    expect(await scanReceipt()).toBeNull()
    sendResult({ status: 'success', scannedImages: [] })
    await expect(scanReceipt()).rejects.toThrow()
  })
  it('returns the original cropped JPEG bytes for one page', async () => {
    sendResult({ status: 'success', scannedImages: [btoa('image-bytes')] })
    const file = (await scanReceipt())!
    expect(file.type).toBe('image/jpeg')
    expect(new TextDecoder().decode(await read(file))).toBe('image-bytes')
  })
  it('preserves multiple scanned pages in one receipt PDF', async () => {
    // SOI + baseline SOF with one component and 40 x 20 dimensions.
    const jpeg = btoa(String.fromCharCode(255,216,255,192,0,11,8,0,20,0,40,1,1,17,0,255,217))
    sendResult({ status: 'success', scannedImages: [jpeg,jpeg] })
    const file = (await scanReceipt())!
    expect(file.type).toBe('application/pdf')
    const doc = await PDFDocument.load(new Uint8Array(await read(file)))
    expect(doc.getPageCount()).toBe(2)
  })
  it('rejects a scan larger than the existing receipt limit', async () => {
    sendResult({ scannedImages: ['a'.repeat(Math.ceil(MAX_FILE_SIZE / 3) * 4 + 4)] })
    await expect(scanReceipt()).rejects.toBeInstanceOf(RangeError)
  })
})
