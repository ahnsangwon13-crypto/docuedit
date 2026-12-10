import type { EraseOverlay, OcrWord, PageItem } from '../types'
import { loadImage } from './images'
import { mergeLineRects, sameLine, type OcrBox } from './ocrSelect'

export interface Raster {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
}

let rasterCache: { url: string; raster: Raster } | null = null

/** The page bitmap as loaded, without overlays. */
export async function pageRaster(page: PageItem): Promise<Raster | null> {
  if (rasterCache?.url === page.imageUrl) return rasterCache.raster
  try {
    const image = await loadImage(page.imageUrl)
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx || canvas.width < 1 || canvas.height < 1) return null
    ctx.drawImage(image, 0, 0)
    const raster = { ctx, width: canvas.width, height: canvas.height }
    rasterCache = { url: page.imageUrl, raster }
    return raster
  } catch {
    return null
  }
}

function tightBox(box: OcrBox, page: PageItem): OcrBox {
  const padX = Math.min(2, Math.max(0.6, box.height * 0.05))
  const padY = Math.min(1.6, Math.max(0.4, box.height * 0.06))
  const x = Math.max(0, box.x - padX)
  const y = Math.max(0, box.y - padY)
  const right = Math.min(page.width, box.x + box.width + padX)
  const bottom = Math.min(page.height, box.y + box.height + padY)
  return { x, y, width: Math.max(4, right - x), height: Math.max(4, bottom - y) }
}

function rgb(r: number, g: number, b: number): string {
  return `rgb(${r}, ${g}, ${b})`
}

function hex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`
}

export interface RedactPlan {
  erases: EraseOverlay[]
  /** Dominant ink color of the erased glyphs, or null when it could not be read. */
  inkColor: string | null
}

/** Decodes the page bitmap ahead of the first edit so the edit box opens without a visible delay. */
export function prepareRedact(page: PageItem): void {
  void pageRaster(page)
}

export async function redactPlan(page: PageItem, words: OcrWord[]): Promise<RedactPlan> {
  if (words.length === 0) return { erases: [], inkColor: null }
  const raster = await pageRaster(page)
  const scans = raster ? words.map((word) => scanWord(raster, word, page, neighbourLimits(word, page.ocrWords ?? words))) : null
  const fitted = scans ? mergeLineRects(scans.map((scan) => ({ text: '', ...scan.box }))) : null
  const lines = (fitted ?? mergeLineRects(words).map((box) => tightBox(box, page))).filter(
    (box) => box.width > 0.5 && box.height > 0.5
  )
  const colors = raster ? lines.map((box) => sampleNear(raster, box, page)) : lines.map(() => '#ffffff')
  const erases: EraseOverlay[] = lines.map((box, index) => ({
    id: crypto.randomUUID(),
    type: 'erase',
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    color: colors[index] ?? '#ffffff'
  }))
  return { erases, inkColor: scans ? dominantInk(scans.flatMap((scan) => scan.ink)) : null }
}

function dominantInk(samples: number[][]): string | null {
  if (samples.length < 6) return null
  const sorted = samples
    .map((sample) => ({ sample, lum: sample[0] * 0.299 + sample[1] * 0.587 + sample[2] * 0.114 }))
    .sort((a, b) => a.lum - b.lum)
  const take = sorted.slice(0, Math.max(3, Math.floor(sorted.length * 0.4)))
  const sum = take.reduce((acc, item) => [acc[0] + item.sample[0], acc[1] + item.sample[1], acc[2] + item.sample[2]], [0, 0, 0])
  const n = take.length
  return hex(sum[0] / n, sum[1] / n, sum[2] / n)
}

interface WordScan {
  box: OcrBox
  ink: number[][]
}

/**
 * How far left/right the ink of `word` may be searched: halfway to the next recognized word on the line.
 * Syllables inside a Korean word sit closer than the scan margin, so without this a one-syllable word
 * would pick up its neighbour.
 */
function neighbourLimits(word: OcrWord, pageWords: OcrWord[]): ScanLimits {
  const right = word.x + word.width
  let left = -Infinity
  let limit = Infinity
  let lineHeight = word.height
  for (const other of pageWords) {
    if (other === word || !sameLine(other, word)) continue
    lineHeight = Math.max(lineHeight, other.height)
    const otherRight = other.x + other.width
    const center = other.x + other.width / 2
    if (center < word.x + word.width / 2) left = Math.max(left, Math.min(word.x, (otherRight + word.x) / 2))
    else limit = Math.min(limit, Math.max(right, (other.x + right) / 2))
  }
  return { left, right: limit, lineHeight }
}

interface ScanLimits {
  left: number
  right: number
  /** Tallest OCR box on the word's line; word boxes can be shorter than the glyphs they hold. */
  lineHeight: number
}

/**
 * Finds the glyph ink inside a word box. Rows/columns that are dark across the whole box and
 * keep going past it are table rules: they are left out of the ink and the erase box stops short of them.
 */
function scanWord(raster: Raster, word: OcrWord, page: PageItem, limits: ScanLimits): WordScan {
  const { width, height } = raster
  const sx = width / Math.max(1, page.width)
  const sy = height / Math.max(1, page.height)
  const margin = Math.max(1.5, word.height * 0.2)
  const reach = Math.max(margin, limits.lineHeight * 0.6)
  const x0 = clampInt(Math.floor(Math.max(word.x - margin, limits.left) * sx), 0, width - 1)
  let y0 = clampInt(Math.floor((word.y - margin) * sy), 0, height - 1)
  const x1 = clampInt(Math.ceil(Math.min(word.x + word.width + margin, limits.right) * sx), x0 + 1, width)
  let y1 = clampInt(Math.ceil((word.y + word.height + margin) * sy), y0 + 1, height)
  const ext = Math.max(3, Math.round(word.height * 0.6 * Math.max(sx, sy)))
  const ex0 = Math.max(0, x0 - ext)
  const ey0 = Math.max(0, Math.min(y0 - ext, Math.floor((word.y - reach) * sy)))
  const ex1 = Math.min(width, x1 + ext)
  const ey1 = Math.min(height, Math.max(y1 + ext, Math.ceil((word.y + word.height + reach) * sy)))
  const ew = ex1 - ex0
  const data = raster.ctx.getImageData(ex0, ey0, ew, ey1 - ey0).data
  const idx = (x: number, y: number): number => ((y - ey0) * ew + (x - ex0)) * 4
  const lumAt = (x: number, y: number): number => {
    const i = idx(x, y)
    return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
  }

  const border: number[] = []
  for (let x = x0; x < x1; x += 1) {
    border.push(lumAt(x, y0))
    if (y1 - y0 > 1) border.push(lumAt(x, y1 - 1))
  }
  for (let y = y0; y < y1; y += 1) {
    border.push(lumAt(x0, y))
    if (x1 - x0 > 1) border.push(lumAt(x1 - 1, y))
  }
  border.sort((a, b) => a - b)
  const paper = border[Math.min(border.length - 1, Math.floor(border.length * 0.72))] ?? 255
  const threshold = Math.min(paper - 28, 188)
  const inkThreshold = Math.min(paper - 70, 150)
  const dark = (x: number, y: number): boolean => lumAt(x, y) <= threshold

  const darkShare = (ax: number, bx: number, ay: number, by: number): number => {
    const total = (bx - ax) * (by - ay)
    if (total <= 0) return 0
    let count = 0
    for (let y = ay; y < by; y += 1) for (let x = ax; x < bx; x += 1) if (dark(x, y)) count += 1
    return count / total
  }

  // Glyphs taller than the OCR box: follow the ink up and down until a clear gap or a table rule.
  const boxTop = clampInt(Math.floor(word.y * sy), ey0, ey1 - 1)
  const boxBottom = clampInt(Math.ceil((word.y + word.height) * sy), boxTop + 1, ey1)
  const rowShare = (y: number): number => darkShare(x0, x1, y, y + 1)
  let seedTop = -1
  let seedBottom = -1
  for (let y = boxTop; y < boxBottom; y += 1) {
    const share = rowShare(y)
    if (share <= 0 || share >= 0.9) continue
    if (seedTop < 0) seedTop = y
    seedBottom = y
  }
  if (seedTop >= 0) {
    const gap = Math.max(2, Math.round(limits.lineHeight * sy * 0.12))
    const follow = (from: number, step: number, stop: number): number => {
      let edge = from
      let empty = 0
      for (let y = from + step; y !== stop && empty < gap; y += step) {
        const share = rowShare(y)
        if (share >= 0.9) break
        if (share > 0) {
          edge = y
          empty = 0
        } else empty += 1
      }
      return edge
    }
    y0 = Math.min(y0, follow(seedTop, -1, ey0 - 1))
    y1 = Math.max(y1, follow(seedBottom, 1, ey1) + 1)
  }

  const ruleRows = new Set<number>()
  if (x0 - ex0 >= 2 || ex1 - x1 >= 2) {
    for (let y = y0; y < y1; y += 1) {
      if (darkShare(x0, x1, y, y + 1) < 0.9) continue
      const left = x0 - ex0 >= 2 ? darkShare(ex0, x0, y, y + 1) : 0
      const right = ex1 - x1 >= 2 ? darkShare(x1, ex1, y, y + 1) : 0
      if (left >= 0.75 || right >= 0.75) ruleRows.add(y)
    }
  }
  const ruleCols = new Set<number>()
  if (y0 - ey0 >= 2 || ey1 - y1 >= 2) {
    for (let x = x0; x < x1; x += 1) {
      if (darkShare(x, x + 1, y0, y1) < 0.9) continue
      const top = y0 - ey0 >= 2 ? darkShare(x, x + 1, ey0, y0) : 0
      const bottom = ey1 - y1 >= 2 ? darkShare(x, x + 1, y1, ey1) : 0
      if (top >= 0.75 || bottom >= 0.75) ruleCols.add(x)
    }
  }
  for (const y of [...ruleRows]) {
    for (const ny of [y - 1, y + 1]) {
      if (ny >= y0 && ny < y1 && !ruleRows.has(ny) && darkShare(x0, x1, ny, ny + 1) >= 0.6) ruleRows.add(ny)
    }
  }
  for (const x of [...ruleCols]) {
    for (const nx of [x - 1, x + 1]) {
      if (nx >= x0 && nx < x1 && !ruleCols.has(nx) && darkShare(nx, nx + 1, y0, y1) >= 0.6) ruleCols.add(nx)
    }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -1
  let maxY = -1
  const ink: number[][] = []
  const wx0 = Math.floor(word.x * sx)
  const wy0 = Math.floor(word.y * sy)
  const wx1 = Math.ceil((word.x + word.width) * sx)
  const wy1 = Math.ceil((word.y + word.height) * sy)
  for (let y = y0; y < y1; y += 1) {
    if (ruleRows.has(y)) continue
    for (let x = x0; x < x1; x += 1) {
      if (ruleCols.has(x)) continue
      const lum = lumAt(x, y)
      if (lum > threshold) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (lum <= inkThreshold && x >= wx0 && x < wx1 && y >= wy0 && y < wy1) {
        const i = idx(x, y)
        ink.push([data[i], data[i + 1], data[i + 2]])
      }
    }
  }
  if (maxX < 0) return { box: tightBox(word, page), ink }

  const padX = Math.max(1.1, word.height * 0.06) * sx
  const padY = Math.max(1.1, word.height * 0.08) * sy
  let left = Math.max(0, limits.left * sx, minX - padX)
  let top = Math.max(0, minY - padY)
  let right = Math.min(width, limits.right * sx, maxX + 1 + padX)
  let bottom = Math.min(height, maxY + 1 + padY)
  const gapX = Math.ceil(0.8 * sx)
  const gapY = Math.ceil(0.8 * sy)
  const inset = { left, top, right, bottom }
  for (const y of ruleRows) {
    if (y < minY) inset.top = Math.max(inset.top, y + 1 + gapY)
    else if (y > maxY) inset.bottom = Math.min(inset.bottom, y - gapY)
  }
  for (const x of ruleCols) {
    if (x < minX) inset.left = Math.max(inset.left, x + 1 + gapX)
    else if (x > maxX) inset.right = Math.min(inset.right, x - gapX)
  }
  if (inset.bottom - inset.top >= 2 && inset.right - inset.left >= 2) {
    left = inset.left
    top = inset.top
    right = inset.right
    bottom = inset.bottom
  }
  const box = {
    x: left / sx,
    y: top / sy,
    width: Math.max(2 / sx, (right - left) / sx),
    height: Math.max(2 / sy, (bottom - top) / sy)
  }
  return { box, ink }
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function sampleNear(raster: Raster, box: OcrBox, page: PageItem): string {
  const { ctx, width, height } = raster
  const sx = width / Math.max(1, page.width)
  const sy = height / Math.max(1, page.height)
  const px = Math.round(box.x * sx)
  const py = Math.round(box.y * sy)
  const pw = Math.max(1, Math.round(box.width * sx))
  const ph = Math.max(1, Math.round(box.height * sy))
  const samples: number[][] = []
  const take = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const pixel = ctx.getImageData(x, y, 1, 1).data
    samples.push([pixel[0], pixel[1], pixel[2]])
  }
  for (let i = 0; i < 5; i += 1) take(px + Math.round((pw * (i + 1)) / 6), py - 3)
  for (let i = 0; i < 5; i += 1) take(px + Math.round((pw * (i + 1)) / 6), py + ph + 2)
  for (let i = 0; i < 3; i += 1) take(px - 3, py + Math.round((ph * (i + 1)) / 4))
  if (samples.length === 0) return '#ffffff'
  // Lines and neighbouring glyphs are darker than paper; keep the brighter half.
  const bright = samples
    .slice()
    .sort((a, b) => b[0] + b[1] + b[2] - (a[0] + a[1] + a[2]))
    .slice(0, Math.max(1, Math.ceil(samples.length / 2)))
  const sum = bright.reduce((acc, sample) => [acc[0] + sample[0], acc[1] + sample[1], acc[2] + sample[2]], [0, 0, 0])
  const n = bright.length
  const r = Math.round(sum[0] / n)
  const g = Math.round(sum[1] / n)
  const b = Math.round(sum[2] / n)
  if (r + g + b < 210) return '#ffffff'
  return rgb(r, g, b)
}
