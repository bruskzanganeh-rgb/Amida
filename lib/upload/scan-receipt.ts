import { DocumentScanner, ResponseType } from '@capgo/capacitor-document-scanner'
import { MAX_FILE_SIZE } from './file-validation'

export async function scanReceipt(): Promise<File | null> {
  const result = await DocumentScanner.scanDocument({ responseType: ResponseType.Base64 })
  if (result.status === 'cancel') return null
  const pages = result.scannedImages
  if (!pages?.length) throw new Error('Empty scan')
  if (pages.reduce((size, page) => size + page.length, 0) > Math.ceil(MAX_FILE_SIZE / 3) * 4) {
    throw new RangeError('Scan too large')
  }
  const bytes = (page: string) => Uint8Array.from(atob(page), char => char.charCodeAt(0))
  if (pages.length === 1) return new File([bytes(pages[0])], 'receipt.jpg', { type: 'image/jpeg' })

  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  for (const page of pages) {
    const image = await pdf.embedJpg(bytes(page))
    pdf.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
  }
  return new File([new Uint8Array(await pdf.save())], 'receipt.pdf', { type: 'application/pdf' })
}
