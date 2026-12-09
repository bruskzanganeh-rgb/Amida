/** Wrap without discarding text. Width is supplied by the actual PDF font. */
export function pdfTextLines(text: string, maxWidth: number, measure: (text: string) => number): string[] {
 const lines: string[] = []
 const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
 for (const paragraph of text.split(/\r?\n/)) {
  let line = ''
  for (const { segment: char } of graphemes.segment(paragraph)) {
   while (line && measure(line + char) > maxWidth) {
    const split = line.lastIndexOf(' ') + 1
    if (split > 0) { lines.push(line.slice(0, split)); line = line.slice(split) }
    else { lines.push(line); line = '' }
   }
   line += char
  }
  lines.push(line)
 }
 return lines
}
