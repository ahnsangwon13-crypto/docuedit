import type { OcrWord, PageItem } from '../types'
import { koreanFonts } from './fonts'
import { sameLine } from './ocrSelect'
import { pageRaster, type Raster } from './redact'
import { DEFAULT_FONT, fontStack } from './textMetrics'

/** Height every glyph image is scaled to before comparing. */
const NORM_H = 28
const MAX_NORM_W = NORM_H * 14
const RENDER_PX = 72
const MAX_CHARS = 10
/** Words compared per line: the selection plus its nearest neighbours, so one syllable is never judged alone. */
const LINE_WORDS = 6
const MAX_TARGETS = 10
const BOLD_TRIES = 6
/** The edit box is live while this runs on the main thread. */
const TIME_BUDGET_MS = 250
/**
 * Below this the recognized text probably does not match the image (misread or cut wrong by OCR):
 * the default font is kept, regular, and the size comes from the line's ink height alone.
 */
const TRUST_SCORE = 0.72
/** A word whose best match stays below this was probably cut wrong by OCR; it only adds noise. */
const RELIABLE_SCORE = 0.62
/** Score lead needed to switch away from the default font, and over the runner-up family. */
const SWITCH_MARGIN = 0.03
const RUNNER_UP_MARGIN = 0.012
/** Fewer Hangul syllables than this make shape scores unreliable; the margins are doubled. */
const SHORT_HANGUL = 3
/** Word-by-word size estimates on one line further apart than this mean the recognized text is off. */
const TEXT_SIZE_SPREAD = 1.2
/** Bold needs this much more ink than the regular face of the same family draws for the same text. */
const BOLD_INK_RATIO = 1.28

export interface FontMatch {
  family: string
  bold: boolean
  /** Font size in page units for each requested run, from the ink height of the words on its line. */
  sizes: (number | null)[]
  /** True when the family/weight came from the image rather than the default. */
  confident: boolean
  score: number
  runnerUp: number
  fallbackScore: number
  ms: number
}

interface Glyphs {
  w: number
  data: Float32Array
  mass: number
  aspect: number
  /** Ink height in page units (target) or as a share of the font size (candidate). */
  inkHeight: number
  /** Ink top and bottom in page units (target only). */
  inkTop: number
  inkBottom: number
}

interface Target {
  text: string
  word: OcrWord
  glyphs: Glyphs
  weight: number
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

let scratch: { render: CanvasRenderingContext2D; norm: CanvasRenderingContext2D; crop: CanvasRenderingContext2D } | null = null

function contexts(): typeof scratch {
  if (scratch) return scratch
  const make = (): CanvasRenderingContext2D | null =>
    document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const render = make()
  const norm = make()
  const crop = make()
  if (!render || !norm || !crop) return null
  scratch = { render, norm, crop }
  return scratch
}

function fit(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  if (ctx.canvas.width < width) ctx.canvas.width = width
  if (ctx.canvas.height < height) ctx.canvas.height = height
}

/** A row or column of ink holds at least one pixel this dark; anti-aliased glyph edges reach it. */
const INKED_PEAK = 0.15

/** Bounding box of rows/columns holding at least ~half a pixel of ink. */
function inkBox(density: Float32Array, width: number, height: number): Box | null {
  const rows = new Float32Array(height)
  const cols = new Float32Array(width)
  const rowPeak = new Float32Array(height)
  const colPeak = new Float32Array(width)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const d = density[y * width + x]
      rows[y] += d
      cols[x] += d
      if (d > rowPeak[y]) rowPeak[y] = d
      if (d > colPeak[x]) colPeak[x] = d
    }
  }
  // A faint wash (watermark, tint) adds up over a long row without ever being stroke-dark.
  const rowInked = (y: number): boolean => rows[y] >= 0.6 && rowPeak[y] >= INKED_PEAK
  const colInked = (x: number): boolean => cols[x] >= 0.6 && colPeak[x] >= INKED_PEAK
  let top = 0
  while (top < height && !rowInked(top)) top += 1
  let bottom = height - 1
  while (bottom > top && !rowInked(bottom)) bottom -= 1
  let left = 0
  while (left < width && !colInked(left)) left += 1
  let right = width - 1
  while (right > left && !colInked(right)) right -= 1
  if (top >= height || left >= width) return null
  return { left, top, width: right - left + 1, height: bottom - top + 1 }
}

/** Scales the inked box of a density map (0 paper .. 1 ink) to NORM_H rows and `width` columns. */
function normalize(density: Float32Array, srcW: number, box: Box, width: number): Float32Array | null {
  const ctx = contexts()
  if (!ctx) return null
  fit(ctx.crop, box.width, box.height)
  const image = ctx.crop.createImageData(box.width, box.height)
  for (let y = 0; y < box.height; y += 1) {
    for (let x = 0; x < box.width; x += 1) {
      const v = 255 - Math.round(density[(box.top + y) * srcW + box.left + x] * 255)
      const i = (y * box.width + x) * 4
      image.data[i] = v
      image.data[i + 1] = v
      image.data[i + 2] = v
      image.data[i + 3] = 255
    }
  }
  ctx.crop.putImageData(image, 0, 0)
  return drawNormalized(ctx.crop.canvas, { left: 0, top: 0, width: box.width, height: box.height }, width)
}

function drawNormalized(source: CanvasImageSource, box: Box, width: number): Float32Array | null {
  const ctx = contexts()
  if (!ctx) return null
  const norm = ctx.norm
  fit(norm, width, NORM_H)
  norm.imageSmoothingEnabled = true
  norm.imageSmoothingQuality = 'high'
  norm.fillStyle = '#fff'
  norm.fillRect(0, 0, width, NORM_H)
  norm.drawImage(source, box.left, box.top, box.width, box.height, 0, 0, width, NORM_H)
  const data = norm.getImageData(0, 0, width, NORM_H).data
  const out = new Float32Array(width * NORM_H)
  for (let i = 0; i < out.length; i += 1) out[i] = 1 - data[i * 4] / 255
  return blur(out, width, NORM_H)
}

function blur(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x
      const l = x > 0 ? src[i - 1] : 0
      const r = x < width - 1 ? src[i + 1] : 0
      tmp[i] = (l + 2 * src[i] + r) / 4
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x
      const u = y > 0 ? tmp[i - width] : 0
      const d = y < height - 1 ? tmp[i + width] : 0
      out[i] = (u + 2 * tmp[i] + d) / 4
    }
  }
  return out
}

function sum(values: Float32Array): number {
  let total = 0
  for (let i = 0; i < values.length; i += 1) total += values[i]
  return total
}

function percentile(values: Float32Array, share: number): number {
  const sorted = Float32Array.from(values).sort()
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * share)))]
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Pixels at least this dark (0 paper .. 1 ink) are certainly glyph strokes, rules or other print. */
const STRONG_INK = 0.5
/** Background level (pale tint, cell shading, watermark) above which the crop's paper is not clean. */
const TINTED_PAPER = 0.08
/**
 * Cell shading, watermarks and security patterns (the emblem behind a 등본's text) are pale but cover
 * whole rows, so they read as ink and stretch the glyph box to the crop's height. The local paper level
 * is the lightest value around each pixel over a window wider than a stroke: strokes vanish from it while
 * broad shading stays, and it is taken out. Where the paper is tinted, pale print away from every stroke is
 * dropped too (anti-aliasing sits right beside strokes). A clean crop is left exactly as it was.
 */
function dropBackground(density: Float32Array, width: number, height: number, radius: number): void {
  const r = Math.max(2, Math.round(radius))
  const rowMin = new Float32Array(density.length)
  for (let y = 0; y < height; y += 1) {
    const row = y * width
    for (let x = 0; x < width; x += 1) {
      let low = 1
      for (let k = Math.max(0, x - r); k <= Math.min(width - 1, x + r); k += 1) low = Math.min(low, density[row + k])
      rowMin[row + x] = low
    }
  }
  // Capped below ink, so a pixel inside a heavy stroke cluster keeps full ink.
  const level = new Float32Array(density.length)
  let tinted = 0
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      let low = 1
      for (let k = Math.max(0, y - r); k <= Math.min(height - 1, y + r); k += 1) low = Math.min(low, rowMin[k * width + x])
      const value = Math.min(0.45, low)
      level[y * width + x] = value
      if (value > TINTED_PAPER) tinted += 1
    }
  }
  if (tinted < density.length * 0.02) return
  const near = new Uint8Array(density.length)
  const n = 2
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (density[y * width + x] <= STRONG_INK) continue
      for (let yy = Math.max(0, y - n); yy <= Math.min(height - 1, y + n); yy += 1) {
        near.fill(1, yy * width + Math.max(0, x - n), yy * width + Math.min(width - 1, x + n) + 1)
      }
    }
  }
  for (let i = 0; i < density.length; i += 1) {
    if (!near[i]) {
      density[i] = 0
      continue
    }
    const bg = level[i]
    if (bg <= TINTED_PAPER) continue
    const floor = Math.min(0.5, bg + 0.05)
    density[i] = Math.max(0, (density[i] - floor) / (1 - floor))
  }
}

/**
 * Table rules crossing the crop: rows (columns) printed across nearly all of it, and the anti-aliased
 * half-rows beside them, which otherwise join the glyph band and inflate the measured size.
 */
function dropRules(density: Float32Array, width: number, height: number): void {
  const across = (length: number, at: (k: number) => number, threshold: number): number => {
    let hit = 0
    for (let k = 0; k < length; k += 1) if (at(k) > threshold) hit += 1
    return hit / Math.max(1, length)
  }
  const sweep = (count: number, length: number, at: (line: number, k: number) => number, clear: (line: number) => void): void => {
    const rule = new Uint8Array(count)
    for (let line = 0; line < count; line += 1) {
      if (across(length, (k) => at(line, k), 0.25) >= 0.9) rule[line] = 1
    }
    for (let line = 0; line < count; line += 1) {
      if (rule[line]) {
        clear(line)
        continue
      }
      const besideRule = (line > 0 && rule[line - 1]) || (line < count - 1 && rule[line + 1]) || (line > 1 && rule[line - 2]) || (line < count - 2 && rule[line + 2])
      if (besideRule && across(length, (k) => at(line, k), 0.1) >= 0.6) clear(line)
    }
  }
  sweep(
    height,
    width,
    (y, x) => density[y * width + x],
    (y) => density.fill(0, y * width, (y + 1) * width)
  )
  sweep(
    width,
    height,
    (x, y) => density[y * width + x],
    (x) => {
      for (let y = 0; y < height; y += 1) density[y * width + x] = 0
    }
  )
}

/**
 * The original word as a normalized ink image, with table rules and pale background removed. OCR word boxes can be shorter
 * than the glyphs, so the crop reaches up to `lineHeight` above and below the box and is then cut at the
 * first clear gap of empty rows on each side.
 */
function targetGlyphs(raster: Raster, page: PageItem, word: OcrWord, lineHeight: number): Glyphs | null {
  const sx = raster.width / Math.max(1, page.width)
  const sy = raster.height / Math.max(1, page.height)
  const mx = word.height * 0.12
  const reach = Math.max(word.height * 0.18, lineHeight * 0.6)
  const x0 = Math.max(0, Math.floor((word.x - mx) * sx))
  const y0 = Math.max(0, Math.floor((word.y - reach) * sy))
  const x1 = Math.min(raster.width, Math.ceil((word.x + word.width + mx) * sx))
  const y1 = Math.min(raster.height, Math.ceil((word.y + word.height + reach) * sy))
  const w = x1 - x0
  const h = y1 - y0
  if (w < 6 || h < 10) return null
  const pixels = raster.ctx.getImageData(x0, y0, w, h).data
  const lum = new Float32Array(w * h)
  for (let i = 0; i < lum.length; i += 1) {
    lum[i] = pixels[i * 4] * 0.299 + pixels[i * 4 + 1] * 0.587 + pixels[i * 4 + 2] * 0.114
  }
  const paper = percentile(lum, 0.85)
  const ink = percentile(lum, 0.02)
  if (paper - ink < 50) return null
  const density = new Float32Array(lum.length)
  for (let i = 0; i < lum.length; i += 1) density[i] = Math.max(0, Math.min(1, (paper - lum[i]) / (paper - ink)))
  dropBackground(density, w, h, lineHeight * sy * 0.14)
  dropRules(density, w, h)

  const rows = new Float32Array(h)
  const peaks = new Float32Array(h)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const d = density[y * w + x]
      rows[y] += d
      if (d > peaks[y]) peaks[y] = d
    }
  }
  const inked = (y: number): boolean => rows[y] >= 0.6 && peaks[y] >= INKED_PEAK
  const boxTop = Math.max(0, Math.floor(word.y * sy) - y0)
  const boxBottom = Math.min(h - 1, Math.ceil((word.y + word.height) * sy) - y0 - 1)
  let first = -1
  let last = -1
  for (let y = boxTop; y <= boxBottom; y += 1) {
    if (!inked(y)) continue
    if (first < 0) first = y
    last = y
  }
  if (first < 0) return null
  const gap = Math.max(2, Math.round(lineHeight * sy * 0.12))
  const extend = (from: number, step: number): number => {
    let edge = from
    let empty = 0
    for (let y = from + step; y >= 0 && y < h && empty < gap; y += step) {
      if (inked(y)) {
        edge = y
        empty = 0
      } else empty += 1
    }
    return edge
  }
  const bandTop = extend(first, -1)
  const bandBottom = extend(last, 1)
  density.fill(0, 0, bandTop * w)
  density.fill(0, (bandBottom + 1) * w)

  const box = inkBox(density, w, h)
  if (!box || box.height < 7 || box.width < 4) return null
  const normW = Math.max(4, Math.min(MAX_NORM_W, Math.round((box.width * NORM_H) / box.height)))
  const data = normalize(density, w, box, normW)
  if (!data) return null
  return {
    w: normW,
    data,
    mass: sum(data),
    aspect: box.width / box.height,
    inkHeight: box.height / sy,
    inkTop: (y0 + box.top) / sy,
    inkBottom: (y0 + box.top + box.height) / sy
  }
}

/** Draws `text` at RENDER_PX on the render canvas and returns its inked box. */
function renderInk(family: string, bold: boolean, text: string): { canvas: HTMLCanvasElement; box: Box } | null {
  const ctx = contexts()
  if (!ctx) return null
  const render = ctx.render
  render.font = `${bold ? 'bold' : 'normal'} ${RENDER_PX}px ${fontStack(family)}`
  const cw = Math.ceil(render.measureText(text).width + RENDER_PX)
  const ch = Math.ceil(RENDER_PX * 1.8)
  fit(render, cw, ch)
  render.font = `${bold ? 'bold' : 'normal'} ${RENDER_PX}px ${fontStack(family)}`
  render.clearRect(0, 0, cw, ch)
  render.fillStyle = '#000'
  render.textBaseline = 'alphabetic'
  render.fillText(text, RENDER_PX * 0.5, RENDER_PX * 1.3)
  const alpha = render.getImageData(0, 0, cw, ch).data
  const density = new Float32Array(cw * ch)
  for (let i = 0; i < density.length; i += 1) density[i] = alpha[i * 4 + 3] / 255
  const box = inkBox(density, cw, ch)
  return box ? { canvas: render.canvas, box } : null
}

/** The recognized text drawn in `family`, stretched onto the target's normalized size. */
function candidateGlyphs(family: string, bold: boolean, text: string, width: number): Glyphs | null {
  const ink = renderInk(family, bold, text)
  if (!ink) return null
  const { box } = ink
  const data = drawNormalized(ink.canvas, box, width)
  if (!data) return null
  return { w: width, data, mass: sum(data), aspect: box.width / box.height, inkHeight: box.height / RENDER_PX, inkTop: 0, inkBottom: 0 }
}

/** Ink height of `text` drawn in the face, as a share of the font size. */
function inkShare(family: string, bold: boolean, text: string): number | null {
  const ink = renderInk(family, bold, text)
  return ink ? ink.box.height / RENDER_PX : null
}

/**
 * Stand-in text with the usual vertical extent of a line in these scripts (a tall initial and a final
 * consonant), for lines whose recognized text does not match the image well enough to measure against.
 */
function typicalLine(text: string): string {
  let out = ''
  if (/[가-힣]/.test(text)) out += '홍길동청'
  if (/[0-9]/.test(text)) out += '0123456789'
  return out || text
}

function similarity(target: Glyphs, candidate: Glyphs): number {
  let diff = 0
  let total = 0
  for (let i = 0; i < target.data.length; i += 1) {
    diff += Math.abs(target.data[i] - candidate.data[i])
    total += target.data[i] + candidate.data[i]
  }
  if (total <= 0) return 0
  const shape = 1 - diff / total
  return shape - 0.3 * Math.abs(Math.log(candidate.aspect / target.aspect))
}

/** Characters every Korean font has. Anything else (Hanja, symbols) sends each candidate through slow glyph fallback. */
const COMMON_TEXT = /^[가-힣A-Za-z0-9.,:;'"()\-/%&·]+$/

function pickable(word: OcrWord): boolean {
  const text = word.text.trim()
  const length = Array.from(text).length
  return length >= 1 && length <= MAX_CHARS && COMMON_TEXT.test(text) && /[가-힣A-Za-z0-9]/.test(text)
}

function hangulCount(text: string): number {
  return Array.from(text).filter((ch) => /[가-힣]/.test(ch)).length
}

function wordKey(word: OcrWord): string {
  return `${word.text}|${Math.round(word.x)}|${Math.round(word.y)}|${Math.round(word.width)}`
}

/** Words to compare: each run's own words first, then the nearest words on the same OCR line. */
function lineTargets(runs: OcrWord[][], pageWords: OcrWord[]): OcrWord[] {
  const picked: OcrWord[] = []
  const seen = new Set<string>()
  const perRun = Math.max(2, Math.min(LINE_WORDS, Math.floor(MAX_TARGETS / runs.length)))
  const counts = runs.map(() => 0)
  const take = (word: OcrWord, run: number): void => {
    const key = wordKey(word)
    if (counts[run] >= perRun || seen.has(key) || !pickable(word)) return
    seen.add(key)
    picked.push(word)
    counts[run] += 1
  }
  runs.forEach((run, index) => run.forEach((word) => take(word, index)))
  runs.forEach((run, index) => {
    const left = Math.min(...run.map((word) => word.x))
    const right = Math.max(...run.map((word) => word.x + word.width))
    const center = (left + right) / 2
    pageWords
      .filter((word) => run.some((item) => sameLine(item, word)))
      .sort((a, b) => Math.abs(a.x + a.width / 2 - center) - Math.abs(b.x + b.width / 2 - center))
      .forEach((word) => take(word, index))
  })
  return picked
}

interface Scored {
  family: string
  bold: boolean
  /** Similarity per target, NaN where the candidate could not be drawn. */
  perTarget: number[]
  mass: number[]
  inkRatio: number[]
}

function score(targets: Target[], family: string, bold: boolean): Scored {
  const perTarget: number[] = []
  const mass: number[] = []
  const inkRatio: number[] = []
  for (const target of targets) {
    const candidate = candidateGlyphs(family, bold, target.text, target.glyphs.w)
    perTarget.push(candidate ? similarity(target.glyphs, candidate) : Number.NaN)
    mass.push(candidate?.mass ?? Number.NaN)
    inkRatio.push(candidate?.inkHeight ?? Number.NaN)
  }
  return { family, bold, perTarget, mass, inkRatio }
}

function aggregate(item: Scored | undefined, targets: Target[], use: boolean[]): number {
  if (!item) return -1
  let total = 0
  let weight = 0
  targets.forEach((target, i) => {
    if (!use[i]) return
    const value = item.perTarget[i]
    total += (Number.isFinite(value) ? value : 0) * target.weight
    weight += target.weight
  })
  return weight > 0 ? total / weight : -1
}

interface Chosen {
  family: string
  bold: boolean
  y: number
  height: number
}

/** Fonts already settled per page image, so a short word on a known line keeps that line's font. */
const settled = new Map<string, Chosen[]>()

function settledFor(key: string, runs: OcrWord[][]): Chosen | null {
  const list = settled.get(key)
  if (!list?.length) return null
  const word = runs[0][0]
  const cy = word.y + word.height / 2
  const sameRow = list.find((item) => Math.abs(item.y - cy) <= Math.min(item.height, word.height) * 0.5)
  if (sameRow) return sameRow
  return list.find((item) => Math.abs(item.height - word.height) <= word.height * 0.12) ?? null
}

function remember(key: string, runs: OcrWord[][], family: string, bold: boolean): void {
  const list = (settled.get(key) ?? []).filter(
    (item) => !runs.some((run) => run.some((word) => Math.abs(item.y - (word.y + word.height / 2)) <= word.height * 0.5))
  )
  for (const run of runs) {
    const word = run[0]
    list.push({ family, bold, y: word.y + word.height / 2, height: word.height })
  }
  settled.set(key, list.slice(-40))
}

const WEIGHT_SUFFIX =
  /\s+(?:thin|extralight|ultralight|light|semilight|demilight|regular|normal|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|otf|ttf)$/i

/** Strips weight/format suffixes so sibling weights (e.g. NanumBarunGothicOTF Light) don't count as a rival family. */
function baseFamily(name: string): string {
  let out = name.trim()
  while (WEIGHT_SUFFIX.test(out)) out = out.replace(WEIGHT_SUFFIX, '')
  return out.replace(/(?:otf|ttf)$/i, '').trim().toLowerCase()
}

/**
 * Compares the selected words and their neighbours on the same line with the same text drawn in each
 * installed Korean font, and returns the closest family, the weight, and a font size per run.
 * Switches away from the default font only on a clear lead.
 */
export async function matchFont(page: PageItem, runs: OcrWord[][], lastFamily: string): Promise<FontMatch | null> {
  if (runs.length === 0 || runs.some((run) => run.length === 0)) return null
  const [raster, fonts] = await Promise.all([pageRaster(page), koreanFonts()])
  if (!raster) return null
  const started = performance.now()
  const pageWords = page.ocrWords?.length ? page.ocrWords : runs.flat()
  const targets: Target[] = []
  for (const word of lineTargets(runs, pageWords)) {
    const lineHeight = Math.max(word.height, ...pageWords.filter((other) => sameLine(other, word)).map((other) => other.height))
    const glyphs = targetGlyphs(raster, page, word, lineHeight)
    const text = word.text.trim()
    if (glyphs) targets.push({ text, word, glyphs, weight: Math.min(6, Array.from(text).length) })
  }
  if (targets.length === 0) return null

  const cacheKey = `${page.id}|${page.imageUrl}`
  const cached = settledFor(cacheKey, runs)
  const preferred = cached?.family ?? lastFamily
  // The default and the common Korean fonts come first, so a cut-short run still compares the likely ones.
  const families = [...new Set([preferred, lastFamily, DEFAULT_FONT, ...fonts.match])]
  const regular: Scored[] = []
  for (const family of families) {
    regular.push(score(targets, family, false))
    if (performance.now() - started > TIME_BUDGET_MS) break
  }

  const bestPerTarget = targets.map((_, i) => Math.max(...regular.map((item) => item.perTarget[i]).filter(Number.isFinite)))
  let use = bestPerTarget.map((value) => value >= RELIABLE_SCORE)
  if (!use.some(Boolean)) use = targets.map(() => true)
  const agg = (item: Scored | undefined): number => aggregate(item, targets, use)

  const byRegular = regular.slice().sort((a, b) => agg(b) - agg(a))
  const boldFamilies = [...new Set([...byRegular.slice(0, BOLD_TRIES).map((item) => item.family), preferred, DEFAULT_FONT])]
  const bolds = boldFamilies.map((family) => score(targets, family, true))
  const regularOf = (family: string): Scored | undefined => regular.find((item) => item.family === family)
  const boldOf = (family: string): Scored | undefined => bolds.find((item) => item.family === family)
  const familyScore = (family: string): number => Math.max(agg(regularOf(family)), agg(boldOf(family)))

  const ranked = [...new Set(regular.map((item) => item.family))]
    .map((family) => ({ family, score: familyScore(family) }))
    .sort((a, b) => b.score - a.score)
  const best = ranked[0]
  const bestBase = baseFamily(best.family)
  const runnerUp = ranked.find((item) => baseFamily(item.family) !== bestBase)?.score ?? -1
  const hangul = targets.reduce((total, target, i) => total + (use[i] ? hangulCount(target.text) : 0), 0)
  const short = hangul < SHORT_HANGUL
  const switchMargin = short ? SWITCH_MARGIN * 2 : SWITCH_MARGIN
  const runnerMargin = short ? RUNNER_UP_MARGIN * 2 : RUNNER_UP_MARGIN
  const preferredScore = familyScore(preferred)

  const totalWeight = targets.reduce((total, target) => total + target.weight, 0)
  const reliableWeight = targets.reduce((total, target, i) => total + (use[i] ? target.weight : 0), 0)
  const trusted = best.score >= TRUST_SCORE && reliableWeight >= totalWeight * 0.5

  let family = preferred
  let confident = false
  if (trusted) {
    const close = ranked.filter((item) => best.score - item.score < switchMargin).map((item) => item.family)
    if (close.includes(preferred)) {
      family = preferred
      confident = best.family === preferred && best.score - runnerUp >= runnerMargin
    } else if (close.includes(DEFAULT_FONT)) {
      family = DEFAULT_FONT
      confident = true
    } else if (best.score - runnerUp >= runnerMargin) {
      family = best.family
      confident = true
    }
  }

  // Weight is judged on the whole line: bold only when it draws clearly more ink than the regular face.
  const plain = regularOf(family) ?? score(targets, family, false)
  const heavy = boldOf(family) ?? score(targets, family, true)
  let targetMass = 0
  let plainMass = 0
  targets.forEach((target, i) => {
    if (!use[i] || !Number.isFinite(plain.mass[i])) return
    targetMass += target.glyphs.mass
    plainMass += plain.mass[i]
  })
  const inkRatio = plainMass > 0 ? targetMass / plainMass : 1
  const bold = trusted && agg(heavy) > agg(plain) + 0.005 && inkRatio >= BOLD_INK_RATIO
  const face = bold ? heavy : plain

  // Size per run from its whole line. When the recognized text matches the image, each word's ink height
  // over the same word's height in the font; otherwise the line's ink height over a typical line's.
  const lineMode: string[] = []
  const measured = runs.map((run) => {
    const onLine = targets.map((target) => run.some((word) => sameLine(word, target.word)))
    const list = targets.map((target, i) => ({ target, i })).filter(({ i }) => onLine[i])
    if (list.length === 0) {
      lineMode.push('none')
      return null
    }
    const lineScore = aggregate(face, targets, onLine)
    const fromText = list
      .filter(({ i }) => use[i] && Number.isFinite(face.inkRatio[i]) && face.inkRatio[i] > 0)
      .map(({ target, i }) => target.glyphs.inkHeight / face.inkRatio[i])
    // Misread words (a final consonant dropped, 길 read as 71) give sizes that disagree with each other.
    if (lineScore >= TRUST_SCORE && fromText.length > 0 && Math.max(...fromText) <= Math.min(...fromText) * TEXT_SIZE_SPREAD) {
      lineMode.push('text')
      return median(fromText)
    }
    // Words that matched no font were probably cut wrong; their boxes would stretch the line.
    const sure = list.filter(({ i }) => use[i])
    const span = sure.length > 0 ? sure : list
    const top = Math.min(...span.map(({ target }) => target.glyphs.inkTop))
    const bottom = Math.max(...span.map(({ target }) => target.glyphs.inkBottom))
    lineMode.push('line')
    const share = inkShare(face.family, face.bold, typicalLine(span.map(({ target }) => target.text).join(' ')))
    return share ? (bottom - top) / share : null
  })
  const sizes = measured.map((size, run) => {
    if (size) return size
    const known = measured.findIndex((other) => other != null)
    if (known < 0) return null
    const height = (index: number): number => median(runs[index].map((word) => word.height)) ?? 1
    return (measured[known] as number) * (height(run) / height(known))
  })

  if (confident) remember(cacheKey, runs, family, bold)
  const ms = Math.round(performance.now() - started)
  const result: FontMatch = {
    family,
    bold,
    sizes,
    confident,
    score: best.score,
    runnerUp,
    fallbackScore: preferredScore,
    ms
  }
  console.debug(
    '[fontMatch]',
    JSON.stringify({
      ...result,
      best: best.family,
      preferred,
      short,
      inkRatio: Math.round(inkRatio * 100) / 100,
      words: targets.map((target, i) => `${target.text}${use[i] ? '' : '(x)'}`),
      lineMode,
      perSize: targets.map((target, i) => Math.round((target.glyphs.inkHeight / face.inkRatio[i]) * 10) / 10),
      top: ranked.slice(0, 5).map((item) => `${item.family} ${item.score.toFixed(3)}`)
    })
  )
  return result
}
