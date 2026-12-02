import type { OcrWord } from '../types'
import type { GrayImage } from './ocrImage'
import { encodePgm, histogram, otsuThreshold, padGray, percentileFromHistogram, resizeGray } from './ocrImage'
import { isHangul } from './ocrText'
import type { RawLine, SpacingOptions } from './ocrText'

export interface WorkerLike {
  setParameters(params: Record<string, string>): Promise<unknown>
  recognize(
    image: Uint8Array,
    options: Record<string, unknown>,
    output: Record<string, boolean>
  ): Promise<{ data: { text?: string | null; blocks?: unknown } }>
}

export interface EngineConfig {
  psm: number
  fallbackPsms: number[]
  targetLineHeight: number
  maxLineHeight: number
  downTo: number
  minScale: number
  maxScale: number
  maxEdge: number
  pad: number
  normalize: boolean
  kernel: 'lanczos3' | 'catmull' | 'mitchell' | 'bilinear'
  minLineConfidence: number
  spacing?: SpacingOptions
}

export const DEFAULT_ENGINE: EngineConfig = {
  psm: 4,
  fallbackPsms: [6, 11],
  targetLineHeight: 34,
  maxLineHeight: 56,
  downTo: 44,
  minScale: 1,
  maxScale: 3,
  maxEdge: 3200,
  pad: 16,
  normalize: false,
  kernel: 'lanczos3',
  minLineConfidence: 8
}

export interface PreparedImage {
  image: GrayImage
  scale: number
  pad: number
  srcW: number
  srcH: number
  lineHeight: number
}

export function normalizeContrast(gray: GrayImage): GrayImage {
  const hist = histogram(gray)
  const total = gray.data.length
  const black = percentileFromHistogram(hist, total, 0.003)
  let white = 255
  let best = -1
  for (let v = 128; v < 256; v += 1) {
    let s = 0
    for (let k = -3; k <= 3; k += 1) s += hist[Math.max(0, Math.min(255, v + k))]
    if (s > best) {
      best = s
      white = v
    }
  }
  const lo = Math.min(black, white - 40)
  const span = Math.max(1, white - lo)
  const out = new Uint8ClampedArray(gray.data.length)
  const src = gray.data
  for (let i = 0; i < out.length; i += 1) out[i] = ((src[i] - lo) / span) * 255
  return { width: gray.width, height: gray.height, data: out }
}

export function estimateLineHeight(gray: GrayImage): number {
  const hist = histogram(gray)
  const total = gray.data.length
  const threshold = Math.max(90, Math.min(200, otsuThreshold(hist, total)))
  const { width, height } = gray
  const rows = new Uint32Array(height)
  for (let y = 0; y < height; y += 1) {
    const base = y * width
    let n = 0
    for (let x = 0; x < width; x += 1) if (gray.data[base + x] < threshold) n += 1
    rows[y] = n
  }
  const limit = Math.max(2, width * 0.004)
  const bands: { h: number; ink: number }[] = []
  let start = -1
  let ink = 0
  for (let y = 0; y <= height; y += 1) {
    const on = y < height && rows[y] >= limit
    if (on) {
      if (start < 0) start = y
      ink += rows[y]
    } else if (start >= 0) {
      const h = y - start
      if (h >= 6 && h <= 220) bands.push({ h, ink })
      start = -1
      ink = 0
    }
  }
  if (bands.length === 0) return 0
  bands.sort((a, b) => a.h - b.h)
  const sum = bands.reduce((s, b) => s + b.ink, 0)
  let acc = 0
  for (const band of bands) {
    acc += band.ink
    if (acc >= sum / 2) return band.h
  }
  return bands[bands.length - 1].h
}

export function chooseScale(lineHeight: number, srcW: number, srcH: number, cfg: EngineConfig): number {
  let scale = 1
  if (lineHeight > cfg.maxLineHeight) scale = cfg.downTo / lineHeight
  else if (lineHeight > 0 && lineHeight < 12) scale = Math.min(cfg.maxScale, Math.min(2.4, 2200 / Math.max(srcW, srcH)))
  const edge = Math.max(srcW, srcH) * scale
  if (edge > cfg.maxEdge) scale = cfg.maxEdge / Math.max(srcW, srcH)
  return Math.max(0.35, Math.min(cfg.maxScale, scale))
}

export function prepareForOcr(gray: GrayImage, cfg: EngineConfig = DEFAULT_ENGINE): PreparedImage {
  const base = cfg.normalize ? normalizeContrast(gray) : gray
  const lineHeight = estimateLineHeight(base)
  const scale = chooseScale(lineHeight, base.width, base.height, cfg)
  const w = Math.max(1, Math.round(base.width * scale))
  const h = Math.max(1, Math.round(base.height * scale))
  const resized = Math.abs(scale - 1) < 0.02 ? base : resizeGray(base, w, h, cfg.kernel)
  const image = padGray(resized, cfg.pad, 255)
  return { image, scale: resized.width / base.width, pad: cfg.pad, srcW: base.width, srcH: base.height, lineHeight }
}

interface GlyphBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

interface RawWord {
  text: string
  bbox: GlyphBox
  symbols?: Array<{ text?: string; bbox?: GlyphBox }>
}

function collectLines(blocks: unknown): Array<RawLine & { words: RawWord[] }> {
  const lines: Array<RawLine & { words: RawWord[] }> = []
  const list = (blocks as Array<{ paragraphs?: Array<{ lines?: unknown[] }> }> | null | undefined) ?? []
  for (const block of list) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const raw of paragraph.lines ?? []) {
        const line = raw as {
          text?: string
          confidence?: number
          bbox?: GlyphBox
          words?: RawWord[]
        }
        if (!line.text || !line.bbox) continue
        lines.push({
          text: line.text,
          confidence: line.confidence ?? 0,
          bbox: line.bbox,
          words: (line.words ?? []).filter((word) => word.text && word.bbox)
        })
      }
    }
  }
  return lines
}

function wordsOnLine(words: RawWord[], lineIndex: number): OcrWord[] {
  const sorted = words
    .map((word) => ({ text: word.text.replace(/\s+/g, ' ').trim(), bbox: word.bbox }))
    .filter((word) => word.text)
    .sort((a, b) => a.bbox.x0 - b.bbox.x0)
  return sorted.map((word, index) => {
    const next = sorted[index + 1]
    const height = Math.max(4, word.bbox.y1 - word.bbox.y0)
    const gap = next ? next.bbox.x0 - word.bbox.x1 : 0
    return {
      text: word.text,
      x: word.bbox.x0,
      y: word.bbox.y0,
      width: Math.max(2, word.bbox.x1 - word.bbox.x0),
      height,
      space: !next || gap > height * 0.28,
      line: lineIndex
    }
  })
}

function scriptScore(text: string): number {
  let n = 0
  for (const ch of text) {
    if (isHangul(ch) || /[A-Za-z0-9]/.test(ch)) n += 1
  }
  return n
}

interface PassResult {
  lines: { text: string; words: OcrWord[] }[]
  score: number
}

async function runPass(
  worker: WorkerLike,
  prepared: PreparedImage,
  psm: number,
  cfg: EngineConfig
): Promise<PassResult> {
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm),
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
    tessedit_do_invert: '0'
  })
  const result = await worker.recognize(encodePgm(prepared.image), {}, { text: true, blocks: true })
  const raw = collectLines(result.data.blocks).sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const lines: PassResult['lines'] = []
  let score = 0
  const inv = 1 / prepared.scale
  for (const line of raw) {
    if (line.confidence < cfg.minLineConfidence) continue
    const source = wordsOnLine(line.words, lines.length)
    if (source.length === 0) continue
    const words: OcrWord[] = source.map((word) => ({
      ...word,
      x: (word.x - prepared.pad) * inv,
      y: (word.y - prepared.pad) * inv,
      width: Math.max(2, word.width * inv),
      height: Math.max(4, word.height * inv)
    }))
    const text = words.map((word) => word.text).join(' ')
    lines.push({ text, words })
    score += scriptScore(text)
  }
  return { lines, score }
}

export interface OcrResult {
  text: string
  words: OcrWord[]
}

export async function recognizeGray(
  worker: WorkerLike,
  gray: GrayImage,
  cfg: EngineConfig = DEFAULT_ENGINE
): Promise<OcrResult> {
  const prepared = prepareForOcr(gray, cfg)
  let best = await runPass(worker, prepared, cfg.psm, cfg)
  if (best.lines.length === 0) {
    for (const psm of cfg.fallbackPsms) {
      const next = await runPass(worker, prepared, psm, cfg)
      if (next.lines.length > best.lines.length) best = next
      if (best.lines.length > 0) break
    }
  }
  return {
    text: best.lines.map((l) => l.text).join('\n'),
    words: best.lines.flatMap((l) => l.words)
  }
}
