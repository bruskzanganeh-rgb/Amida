import { describe, expect, it } from 'vitest'
import { detectReceiptBounds } from '@/lib/upload/crop-receipt'

const width = 120
const height = 160
function photo(background: number, paper: number, box?: [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = box && x >= box[0] && y >= box[1] && x < box[2] && y < box[3]
      const val = inside ? (y % 12 === 4 && x > box[0] + 5 && x < box[2] - 5 ? 30 : paper) : background
      data.set([val, val, val, 255], (y * width + x) * 4)
    }
  return data
}

describe('web receipt crop', () => {
  it('detects paper with printed text and preserves the whole receipt with padding', () => {
    const result = detectReceiptBounds(photo(65, 235, [28, 20, 90, 138]), width, height)
    expect(result).toEqual({ x: 22, y: 14, width: 74, height: 130 })
  })
  it('finds a narrow receipt and a receipt on a light table', () => {
    expect(detectReceiptBounds(photo(65, 235, [51, 30, 69, 132]), width, height)).not.toBeNull()
    expect(detectReceiptBounds(photo(200, 235, [28, 20, 90, 138]), width, height)).not.toBeNull()
  })
  it('finds a rotated paper rectangle without clipping it', () => {
    const data = photo(55, 235)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const dx = x - 60,
          dy = y - 80,
          u = dx * 0.966 + dy * 0.259,
          v = -dx * 0.259 + dy * 0.966
        if (Math.abs(u) < 23 && Math.abs(v) < 52) data.set([235, 235, 235, 255], (y * width + x) * 4)
      }
    const result = detectReceiptBounds(data, width, height)
    expect(result).not.toBeNull()
    expect(result!.width).toBeGreaterThan(60)
    expect(result!.height).toBeGreaterThan(100)
  })
  it('does not crop a low contrast or already tightly framed image', () => {
    expect(detectReceiptBounds(photo(225, 235, [28, 20, 90, 138]), width, height)).toBeNull()
    expect(detectReceiptBounds(photo(65, 235, [0, 0, 119, 159]), width, height)).toBeNull()
    expect(detectReceiptBounds(photo(235, 235), width, height)).toBeNull()
  })
})
