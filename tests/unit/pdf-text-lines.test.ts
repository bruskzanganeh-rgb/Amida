import {expect,it} from 'vitest'
import {pdfTextLines} from '@/lib/expenses/pdf-text-lines'
it('wraps long words without losing supplier or amount text',()=>{
 for(const value of ['A very long supplier name without truncation','1234567890.25 EUR','ABCDEFGHIJKLMNOPQRSTUVWXYZ']){
  const lines=pdfTextLines(value,10,text=>text.length)
  expect(lines.join('')).toBe(value);expect(lines.every(line=>line.length<=10)).toBe(true)
 }
})

it('keeps combining accents and joined characters together at line boundaries', () => {
 for (const value of ['Ae\u0301B', 'A👩‍🎤B', 'A🇸🇪B']) {
  const lines = pdfTextLines(value, 1, text => text.length)
  const graphemes = Array.from(new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(value), part => part.segment)
  expect(lines).toEqual(graphemes)
  expect(lines.join('')).toBe(value)
 }
})
it('rechecks the remaining word after wrapping at a space', () => {
 const value = 'a bcdefghijk'
 const lines = pdfTextLines(value, 5, text => text.length)
 expect(lines.join('')).toBe(value)
 expect(lines.every(line => line.length <= 5)).toBe(true)
})
