import { loadImage } from './images'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Text positions inside a PDF line are estimates, so a box can cut through a glyph and leave a sliver of it
 * visible. Looks at the page image and moves each edge outward to the nearest gap in the ink.
 */
export async function fitMasksToInk<T extends Box>(imageUrl: string, pageW: number, pageH: number, boxes: T[]): Promise<T[]> {
  if (!boxes.length) return boxes
  const image = await loadImage(imageUrl)
  const sx = image.naturalWidth / Math.max(1, pageW)
  const sy = image.naturalHeight / Math.max(1, pageH)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return boxes
  const fitted = boxes.map((box) => {
    const reachX = Math.ceil(box.height * 0.7 * sx)
    const reachY = Math.ceil(box.height * 0.35 * sy)
    const left = Math.max(0, Math.floor(box.x * sx) - reachX)
    const top = Math.max(0, Math.floor(box.y * sy) - reachY)
    const w = Math.min(image.naturalWidth, Math.ceil((box.x + box.width) * sx) + reachX) - left
    const h = Math.min(image.naturalHeight, Math.ceil((box.y + box.height) * sy) + reachY) - top
    if (w < 4 || h < 4) return box
    canvas.width = w
    canvas.height = h
    ctx.drawImage(image, left, top, w, h, 0, 0, w, h)
    const { data } = ctx.getImageData(0, 0, w, h)
    const gray = new Uint8Array(w * h)
    for (let i = 0; i < gray.length; i += 1) gray[i] = (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10
    const paper = gray.slice().sort()[Math.floor(gray.length * 0.6)]
    const ink = (x: number, y: number): boolean => gray[y * w + x] < paper - 32

    let x1 = Math.max(0, Math.floor(box.x * sx) - left)
    let x2 = Math.min(w - 1, Math.ceil((box.x + box.width) * sx) - left)
    let y1 = Math.max(0, Math.floor(box.y * sy) - top)
    let y2 = Math.min(h - 1, Math.ceil((box.y + box.height) * sy) - top)
    const blankColumn = (x: number): boolean => {
      let n = 0
      for (let y = y1; y <= y2; y += 1) if (ink(x, y)) n += 1
      return n <= (y2 - y1) * 0.02
    }
    const blankRow = (y: number): boolean => {
      let n = 0
      for (let x = x1; x <= x2; x += 1) if (ink(x, y)) n += 1
      return n <= (x2 - x1) * 0.01
    }
    /** Steps outward from `edge`. A gap as wide as `wide` is a space; a narrower one may be inside a Hangul glyph. */
    const settle = (edge: number, step: 1 | -1, limit: number, last: number, wide: number, blank: (at: number) => boolean): number => {
      let run = 0
      // Blank space just inside the edge belongs to the same gap.
      while (run < wide && blank(edge - step * (run + 1))) run += 1
      let narrow = -1
      for (let i = 0; i <= limit; i += 1) {
        const at = edge + step * i
        if (at < 0 || at > last) break
        if (!blank(at)) {
          run = 0
          continue
        }
        run += 1
        if (narrow < 0) narrow = at
        if (run >= wide) return i < wide ? edge : at - step * (run - 1)
      }
      return narrow < 0 ? edge : narrow
    }
    const wide = Math.max(2, Math.round((y2 - y1) * 0.15))
    const reach = Math.round((y2 - y1) * 0.55)
    const nextLeft = settle(x1, -1, reach, w - 1, wide, blankColumn)
    const nextRight = settle(x2, 1, reach, w - 1, wide, blankColumn)
    x1 = Math.min(x1, nextLeft)
    x2 = Math.max(x2, nextRight)
    y1 = Math.min(y1, settle(y1, -1, reachY, h - 1, 1, blankRow))
    y2 = Math.max(y2, settle(y2, 1, reachY, h - 1, 1, blankRow))
    const x = Math.min(box.x, (left + x1) / sx)
    const y = Math.min(box.y, (top + y1) / sy)
    return {
      ...box,
      x,
      y,
      width: Math.min(pageW, Math.max(box.x + box.width, (left + x2 + 1) / sx)) - x,
      height: Math.min(pageH, Math.max(box.y + box.height, (top + y2 + 1) / sy)) - y
    }
  })
  canvas.width = 0
  canvas.height = 0
  return fitted
}
