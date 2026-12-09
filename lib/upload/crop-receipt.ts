export type ReceiptBounds = { x: number; y: number; width: number; height: number }

/** Conservative paper detection at thumbnail resolution. Ambiguous photos are left intact. */
export function detectReceiptBounds(data: Uint8ClampedArray, width: number, height: number): ReceiptBounds | null {
  if (width < 30 || height < 30) return null
  const count = width * height
  const light = new Uint8Array(count)
  const histogram = new Uint32Array(256)
  for (let i = 0; i < count; i++) {
    const p = i * 4
    light[i] = Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114)
    histogram[light[i]]++
  }
  function percentile(fraction: number) {
    let sum = 0
    for (let i = 0; i < 256; i++) {
      sum += histogram[i]
      if (sum >= count * fraction) return i
    }
    return 255
  }
  const dark = percentile(0.15)
  const bright = percentile(0.96)
  if (bright < 115 || bright - dark < 18) return null
  // Retry several levels: a narrow receipt may occupy less than 15% of a photo,
  // and a white or light wooden table needs a higher threshold than a dark desk.
  const thresholds = [0.63, 0.78, 0.9, 0.48].map((f) => Math.max(100, dark + (bright - dark) * f))
  for (const threshold of thresholds) {
    const candidate = findPaper(light, width, height, threshold)
    if (candidate) return candidate
  }
  return null
}

function findPaper(light: Uint8Array, width: number, height: number, threshold: number): ReceiptBounds | null {
  const count = width * height
  const visited = new Uint8Array(count)
  const queue = new Int32Array(count)
  let best: ReceiptBounds | null = null
  let largest = 0
  let second = 0
  for (let i = 0; i < count; i++) {
    if (visited[i] || light[i] < threshold) continue
    let head = 0,
      tail = 1
    queue[0] = i
    visited[i] = 1
    let left = width,
      right = 0,
      top = height,
      bottom = 0
    while (head < tail) {
      const index = queue[head++]
      const x = index % width,
        y = Math.floor(index / width)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      for (const next of [
        x > 0 ? index - 1 : -1,
        x < width - 1 ? index + 1 : -1,
        y > 0 ? index - width : -1,
        y < height - 1 ? index + width : -1,
      ]) {
        if (next >= 0 && !visited[next] && light[next] >= threshold) {
          visited[next] = 1
          queue[tail++] = next
        }
      }
    }
    if (tail > largest) {
      second = largest
      largest = tail
      best = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
    } else second = Math.max(second, tail)
  }
  if (
    !best ||
    largest < count * 0.035 ||
    second > largest * 0.35 ||
    largest / (best.width * best.height) < 0.55 ||
    best.width < width * 0.07 ||
    best.height < height * 0.1 ||
    best.width * best.height > count * 0.92 ||
    best.x < 2 ||
    best.y < 2 ||
    best.x + best.width > width - 2 ||
    best.y + best.height > height - 2
  )
    return null
  // A bright island on a similarly bright background is not by itself paper.
  // Require contrast on at least two of the four outer edges.
  const contrast: number[] = []
  for (const side of ['left', 'right', 'top', 'bottom']) {
    let inside = 0,
      outside = 0,
      n = 0
    for (let i = 0; i < 20; i++) {
      const x = best.x + Math.floor(((i + 0.5) * best.width) / 20)
      const y = best.y + Math.floor(((i + 0.5) * best.height) / 20)
      let ix = side === 'left' ? best.x : side === 'right' ? best.x + best.width - 1 : x
      let iy = side === 'top' ? best.y : side === 'bottom' ? best.y + best.height - 1 : y
      const dx = side === 'left' ? 1 : side === 'right' ? -1 : 0
      const dy = side === 'top' ? 1 : side === 'bottom' ? -1 : 0
      // Trace the actual edge rather than the enclosing rectangle so a tilted
      // receipt still has four measurable sides.
      while (
        ix >= best.x &&
        ix < best.x + best.width &&
        iy >= best.y &&
        iy < best.y + best.height &&
        light[iy * width + ix] < threshold
      ) {
        ix += dx
        iy += dy
      }
      if (ix < best.x || ix >= best.x + best.width || iy < best.y || iy >= best.y + best.height) continue
      const ox = ix - dx * 3,
        oy = iy - dy * 3
      if (ox < 0 || oy < 0 || ox >= width || oy >= height) continue
      inside += light[iy * width + ix]
      outside += light[oy * width + ox]
      n++
    }
    if (n) contrast.push((inside - outside) / n)
  }
  if (contrast.filter((c) => c >= 14).length < 2) return null
  const pad = Math.ceil(Math.max(width, height) * 0.035)
  const x = Math.max(0, best.x - pad),
    y = Math.max(0, best.y - pad)
  return {
    x,
    y,
    width: Math.min(width, best.x + best.width + pad) - x,
    height: Math.min(height, best.y + best.height + pad) - y,
  }
}

/** Crop only one image, keeping the original available to the caller. */
export async function autoCropReceipt(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, 480 / Math.max(image.naturalWidth, image.naturalHeight))
    const small = document.createElement('canvas')
    small.width = Math.max(1, Math.round(image.naturalWidth * scale))
    small.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = small.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(image, 0, 0, small.width, small.height)
    const bounds = detectReceiptBounds(
      ctx.getImageData(0, 0, small.width, small.height).data,
      small.width,
      small.height,
    )
    if (!bounds) return null
    return await cropDecodedImage(image, file, {
      x: bounds.x / small.width,
      y: bounds.y / small.height,
      width: bounds.width / small.width,
      height: bounds.height / small.height,
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Manual bounds are percentages of the original preview (0 to 1). */
export async function manualCropReceipt(file: File, bounds: ReceiptBounds): Promise<File | null> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return await cropDecodedImage(image, file, bounds)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function cropDecodedImage(image: HTMLImageElement, file: File, bounds: ReceiptBounds): Promise<File | null> {
  const sx = Math.max(0, Math.floor(bounds.x * image.naturalWidth))
  const sy = Math.max(0, Math.floor(bounds.y * image.naturalHeight))
  const sw = Math.min(image.naturalWidth - sx, Math.ceil((bounds.x + bounds.width) * image.naturalWidth) - sx)
  const sh = Math.min(image.naturalHeight - sy, Math.ceil((bounds.y + bounds.height) * image.naturalHeight) - sy)
  if (sw < 1 || sh < 1) return null
  const scale = Math.min(1, 4096 / Math.max(sw, sh))
  const result = document.createElement('canvas')
  result.width = Math.max(1, Math.round(sw * scale))
  result.height = Math.max(1, Math.round(sh * scale))
  const output = result.getContext('2d')
  if (!output) return null
  output.drawImage(image, sx, sy, sw, sh, 0, 0, result.width, result.height)
  const blob = await new Promise<Blob | null>((resolve) => result.toBlob(resolve, 'image/jpeg', 0.94))
  return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '-cropped.jpg', { type: 'image/jpeg' }) : null
}
