import { PDFDocument, PDFFont, PDFPage, PDFPageDrawTextOptions, PDFName, PDFHexString, rgb, pushGraphicsState, popGraphicsState, beginText, endText, setFontAndSize, setTextMatrix, showText, setFillingColor } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { exportFontkit } from './export-fontkit'
// @ts-expect-error bidi-js has no bundled declarations
import bidiFactory from 'bidi-js'
import { pdfTextLines } from '@/lib/expenses/pdf-text-lines'

const bidi = bidiFactory() as {
  getEmbeddingLevels(text: string): { levels: Uint8Array }
  getMirroredCharactersMap(text: string, levels: { levels: Uint8Array }): Map<number, string>
}
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
type Face = { font: PDFFont; characters: Set<number>; raw: ReturnType<typeof exportFontkit.create> }
type Run = { text: string; face: Face; level: number; index: number }

/** Fonts are bundled locally. No document text is sent to a font service. */
export async function createExportText(pdf: PDFDocument, content: string) {
  pdf.registerFontkit(exportFontkit)
  const embed = async (file: string): Promise<Face> => {
    const data = await readFile(path.join(process.cwd(), file))
    const font = await pdf.embedFont(data, { subset: true })
    return { font, characters: new Set(font.getCharacterSet()), raw: exportFontkit.create(data) }
  }
  const regular = await embed('public/fonts/Inter-Regular.ttf')
  const bold = await embed('public/fonts/Inter-Bold.ttf')
  const fallbacks: Face[] = []
  const needsFallback = [...content].some(c => !regular.characters.has(c.codePointAt(0)!))
  if (needsFallback) {
    if (/\p{Script=Arabic}/u.test(content)) fallbacks.push(await embed('resources/fonts/AmidaArabic-Regular.ttf'))
    // The full CJK face also covers Chinese and Korean, not just Japanese kana.
    if ([...content].some(c => !regular.characters.has(c.codePointAt(0)!) && !fallbacks.some(f => f.characters.has(c.codePointAt(0)!)) && !/\s/u.test(c))) {
      fallbacks.push(await embed('resources/fonts/AmidaCJK-Regular.ttf'))
    }
  }
  const supports = (face: Face, text: string) => [...text].every(c => face.characters.has(c.codePointAt(0)!) || /[\u200c\u200d\ufe0e\ufe0f]/u.test(c))
  const runs = (text: string, weight: PDFFont = regular.font): Run[] => {
    const preferred = weight === bold.font ? bold : regular
    const levels = bidi.getEmbeddingLevels(text)
    const mirrors = bidi.getMirroredCharactersMap(text, levels)
    const result: Run[] = []
    for (const { segment, index } of graphemes.segment(text)) {
      const level = levels.levels[index] || 0
      // Keep Arabic joining and shaping in one face even when Inter covers a
      // combining mark or punctuation within the right-to-left run.
      const candidates = level % 2 ? [...fallbacks, preferred] : [preferred, ...fallbacks]
      const face = candidates.find(f => supports(f, segment))
      if (!face) throw new Error('PDF font does not support a character in the export')
      const value = mirrors.get(index) || segment
      const last = result[result.length - 1]
      if (last && last.face === face && last.level === level) last.text += value
      else result.push({ text: value, face, level, index })
    }
    // UAX #9 L2: reorder runs, retaining logical text inside each shaped run.
    const max = Math.max(0, ...result.map(r => r.level))
    const odd = result.filter(r => r.level % 2).map(r => r.level)
    const min = odd.length ? Math.min(...odd) : max + 1
    for (let level = max; level >= min; level--) {
      for (let i = 0; i < result.length;) {
        if (result[i].level < level) { i++; continue }
        let end = i + 1
        while (end < result.length && result[end].level >= level) end++
        result.splice(i, end - i, ...result.slice(i, end).reverse())
        i = end
      }
    }
    return result
  }
  const shaped = (run: Run) => /\p{Script=Arabic}/u.test(run.text)
  const runWidth = (run: Run, size: number) => shaped(run)
    ? run.face.raw.layout(run.text).positions.reduce((sum, p) => sum + p.xAdvance, 0) * size / run.face.raw.unitsPerEm
    : run.face.font.widthOfTextAtSize(run.text, size)
  const width = (text: string, size: number, weight = regular.font) => runs(text, weight).reduce((sum, run) => sum + runWidth(run, size), 0)
  const pageFonts = new WeakMap<PDFPage, Map<PDFFont, PDFName>>()
  const draw = (page: PDFPage, text: string, options: PDFPageDrawTextOptions) => {
    const { x = 0, y = 0, size = 12, font = regular.font, maxWidth, lineHeight = size * 1.2, ...rest } = options
    const lines = maxWidth ? pdfTextLines(text, maxWidth, line => width(line, size, font)) : text.split(/\r?\n/)
    lines.forEach((line, index) => {
      let cursorX = x
      const positioned = runs(line, font).map(run => {
        const left = cursorX
        cursorX += runWidth(run, size)
        return { run, left }
      })
      for (const { run, left } of positioned.sort((a, b) => a.run.index - b.run.index)) {
        const baseline = y - index * lineHeight
        if (!shaped(run)) {
          page.drawText(run.text, { ...rest, x: left, y: baseline, size, font: run.face.font })
        } else {
          const layout = run.face.raw.layout(run.text)
          const encoded = run.face.font.encodeText(run.text).asString()
          let dictionary = pageFonts.get(page)
          if (!dictionary) { dictionary = new Map(); pageFonts.set(page, dictionary) }
          let name = dictionary.get(run.face.font)
          if (!name) {
            name = page.node.newFontDictionary(run.face.font.name, run.face.font.ref)
            dictionary.set(run.face.font, name)
          }
          const scale = size / run.face.raw.unitsPerEm
          let cursor = left
          const origins = layout.positions.map(position => {
            const origin = cursor
            cursor += position.xAdvance * scale
            return origin
          })
          // Paint at visual positions but emit character-bearing text in logical
          // order, so selection/extraction does not reverse Arabic words.
          const indices = layout.glyphs.map((_, i) => i)
          if (run.level % 2) indices.reverse()
          const decorations: Array<() => void> = []
          page.pushOperators(pushGraphicsState(), setFillingColor(rest.color || rgb(0, 0, 0)), beginText(), setFontAndSize(name, size))
          indices.forEach(i => {
            const glyph = layout.glyphs[i]
            const position = layout.positions[i]
            const gx = origins[i] + position.xOffset * scale
            const gy = baseline + position.yOffset * scale
            if (glyph.codePoints.length) {
              page.pushOperators(setTextMatrix(1, 0, 0, 1, gx, gy), showText(PDFHexString.of(encoded.slice(i * 4, i * 4 + 4))))
            } else {
              // Shaping may split a letter's dots into decorative glyphs with
              // no Unicode character. Paint those outlines, not bogus text.
              const outline = glyph.path as typeof glyph.path & { scale(x: number, y: number): typeof glyph.path }
              decorations.push(() => page.drawSvgPath(outline.scale(1, -1).toSVG(), { x: gx, y: gy, scale, color: rest.color || rgb(0, 0, 0) }))
            }
          })
          page.pushOperators(endText(), popGraphicsState())
          decorations.forEach(paint => paint())
        }
      }
    })
  }
  return { font: regular.font, boldFont: bold.font, width, draw }
}
