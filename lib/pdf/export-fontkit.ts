import { Readable } from 'node:stream'
import type legacyFontkit from '@pdf-lib/fontkit'
// fontkit exposes no TypeScript declarations. Its font interface is compatible
// with pdf-lib's fontkit contract except for subset serialization (adapted below).
// @ts-expect-error fontkit 2 has no bundled declarations
import { create } from 'fontkit'

type PdfFont = ReturnType<typeof legacyFontkit.create>

/** fontkit 2 fixes missing CJK outlines in the older PDF-specific fork. */
export const exportFontkit = {
  create(data: Uint8Array): PdfFont {
    const font = create(data) as PdfFont
    const createSubset = font.createSubset.bind(font)
    font.createSubset = () => {
      const subset = createSubset() as ReturnType<PdfFont['createSubset']> & { encode(): Uint8Array }
      subset.encodeStream = () => Readable.from([subset.encode()])
      return subset
    }
    return font
  },
}
