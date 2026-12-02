import type { GrayImage } from './ocrImage'
import { gapRuns, inkExtent, measureLineInk } from './ocrInk'
import type { Box } from './ocrInk'

export interface OcrToken {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface RawLine {
  text: string
  confidence: number
  bbox: Box
}

export interface SpacingOptions {
  joinBelowEm: number
  splitAboveEm: number
  splitAnywhereEm: number
}

export const DEFAULT_SPACING: SpacingOptions = {
  joinBelowEm: 0.08,
  splitAboveEm: 0.55,
  splitAnywhereEm: 0.85
}

export function isHangul(ch: string): boolean {
  const c = ch.charCodeAt(0)
  return (c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x1100 && c <= 0x11ff)
}

function isWide(ch: string): boolean {
  const c = ch.charCodeAt(0)
  return isHangul(ch) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3000 && c <= 0x303f) || c === 0x203b
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function isLatin(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
}

const NARROW_LATIN = new Set(['i', 'l', 'j', 'I', '!', '|', '1'])
const SLIM_LATIN = new Set(['t', 'f', 'r', 'J'])
const BROAD_LATIN = new Set(['m', 'w', 'M', 'W'])
const TINY_PUNCT = new Set([',', '.', ':', ';', "'", '`', '\u00b7'])

export function charWidthEm(ch: string): number {
  if (isWide(ch)) return 1
  if (isDigit(ch)) return 0.57
  if (NARROW_LATIN.has(ch)) return 0.3
  if (SLIM_LATIN.has(ch)) return 0.4
  if (BROAD_LATIN.has(ch)) return 0.88
  if (ch >= 'A' && ch <= 'Z') return 0.66
  if (isLatin(ch)) return 0.54
  if (TINY_PUNCT.has(ch)) return 0.3
  switch (ch) {
    case '-':
    case '_':
      return 0.42
    case '(':
    case ')':
    case '[':
    case ']':
      return 0.38
    case '/':
      return 0.42
    case '%':
      return 0.85
    case '@':
      return 0.95
    case '~':
      return 0.8
    case '&':
      return 0.7
    case '+':
    case '=':
      return 0.6
    default:
      return 0.55
  }
}

export function textWidthEm(text: string): number {
  let sum = 0
  for (const ch of text) sum += charWidthEm(ch)
  return sum
}

function charClass(ch: string): 'han' | 'digit' | 'latin' | 'punct' {
  if (isWide(ch)) return 'han'
  if (isDigit(ch)) return 'digit'
  if (isLatin(ch)) return 'latin'
  return 'punct'
}

const LINE_ART = /^[|_\u00a6\u2016\u2014\u2015\u2500-\u257f\\\/\[\]{}()<>~`'".,:;=+*\-\u00b7\s]+$/

export function isNoiseToken(text: string): boolean {
  if (!text) return true
  if (text.length <= 3 && LINE_ART.test(text) && /[|_\u00a6\u2016\u2500-\u257f]/.test(text)) return true
  return false
}

interface Gap {
  start: number
  end: number
}

export interface TokenSpan {
  text: string
  start: number
  end: number
}

function segmentCost(width: number, expected: number, unit: number, emWidth: number): number {
  const sigma = unit * (0.3 + 0.06 * emWidth)
  const d = (width - expected) / sigma
  return d * d
}

export function alignTokens(
  tokens: string[],
  gaps: Gap[],
  inkStart: number,
  inkEnd: number,
  emPx: number
): { spans: TokenSpan[]; boundaries: number[]; fit: number } {
  const k = tokens.length
  const widths = tokens.map((t) => textWidthEm(t))
  const totalEm = widths.reduce((a, b) => a + b, 0) + 0.32 * Math.max(0, k - 1)
  const unit = Math.max(emPx * 0.7, Math.min(emPx * 1.4, (inkEnd - inkStart) / Math.max(0.5, totalEm)))

  if (k === 1) {
    return { spans: [{ text: tokens[0], start: inkStart, end: inkEnd }], boundaries: [], fit: 0 }
  }

  const m = gaps.length
  const gapReward = (g: Gap): number => -6 * Math.min((g.end - g.start) / emPx, 0.8)

  if (m < k - 1) {
    const spans: TokenSpan[] = []
    const total = widths.reduce((a, b) => a + b, 0) + 0.32 * (k - 1)
    let cursor = inkStart
    const span = inkEnd - inkStart
    for (let j = 0; j < k; j += 1) {
      const w = (widths[j] / total) * span
      spans.push({ text: tokens[j], start: cursor, end: cursor + w })
      cursor += w + (0.32 / total) * span
    }
    return { spans, boundaries: [], fit: Infinity }
  }

  const INF = 1e18
  const f: Float64Array[] = Array.from({ length: k }, () => new Float64Array(m).fill(INF))
  const back: Int32Array[] = Array.from({ length: k }, () => new Int32Array(m).fill(-1))

  for (let i = 0; i < m; i += 1) {
    const a = gaps[i].start - inkStart
    f[1][i] = segmentCost(a, widths[0] * unit, unit, widths[0]) + gapReward(gaps[i])
  }
  for (let j = 1; j < k - 1; j += 1) {
    for (let i = j; i < m; i += 1) {
      let best = INF
      let arg = -1
      for (let p = j - 1; p < i; p += 1) {
        if (f[j][p] >= INF) continue
        const a = gaps[i].start - gaps[p].end
        const cost = f[j][p] + segmentCost(a, widths[j] * unit, unit, widths[j])
        if (cost < best) {
          best = cost
          arg = p
        }
      }
      if (arg >= 0) {
        f[j + 1][i] = best + gapReward(gaps[i])
        back[j + 1][i] = arg
      }
    }
  }
  let bestTotal = INF
  let last = -1
  for (let i = k - 2; i < m; i += 1) {
    if (f[k - 1][i] >= INF) continue
    const a = inkEnd - gaps[i].end
    const total = f[k - 1][i] + segmentCost(a, widths[k - 1] * unit, unit, widths[k - 1])
    if (total < bestTotal) {
      bestTotal = total
      last = i
    }
  }
  if (last < 0) {
    return alignTokens(tokens, [], inkStart, inkEnd, emPx)
  }
  const boundaries = new Array<number>(k - 1)
  let cur = last
  for (let j = k - 1; j >= 1; j -= 1) {
    boundaries[j - 1] = cur
    cur = back[j][cur]
  }
  const spans: TokenSpan[] = []
  let start = inkStart
  for (let j = 0; j < k; j += 1) {
    const end = j < k - 1 ? gaps[boundaries[j]].start : inkEnd
    spans.push({ text: tokens[j], start, end })
    if (j < k - 1) start = gaps[boundaries[j]].end
  }
  return { spans, boundaries, fit: bestTotal / k }
}

function isHangulOnly(text: string): boolean {
  const chars = Array.from(text).filter((ch) => ch.trim())
  return chars.length > 0 && chars.every((ch) => isHangul(ch))
}

export function repairScriptSpaces(text: string): string {
  const chars = Array.from(text.normalize('NFC'))
  let out = ''
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]
    const prev = i > 0 ? chars[i - 1] : ''
    if (prev && prev !== ' ' && ch !== ' ' && isHangul(prev) && (isDigit(ch) || isLatin(ch))) out += ' '
    out += ch
  }
  return out.replace(/ +/g, ' ').trim()
}

function proportionalSpans(tokens: string[], start: number, end: number): TokenSpan[] {
  const widths = tokens.map((token) => textWidthEm(token))
  const total = widths.reduce((sum, width) => sum + width, 0) + 0.32 * Math.max(0, tokens.length - 1)
  const span = Math.max(1, end - start)
  const spans: TokenSpan[] = []
  let cursor = start
  for (let i = 0; i < tokens.length; i += 1) {
    const width = (widths[i] / total) * span
    spans.push({ text: tokens[i], start: cursor, end: cursor + width })
    cursor += width + (0.32 / total) * span
  }
  return spans
}

function lastChar(text: string): string {
  return Array.from(text).pop() ?? ''
}

function firstChar(text: string): string {
  return Array.from(text)[0] ?? ''
}

function splitIndexInToken(
  text: string,
  start: number,
  end: number,
  gap: Gap,
  emPx: number,
  allowAnywhere: boolean
): number {
  const chars = Array.from(text)
  if (chars.length < 2) return -1
  const total = chars.reduce((s, c) => s + charWidthEm(c), 0)
  const frac = Math.max(0, Math.min(1, ((gap.start + gap.end) / 2 - start) / Math.max(1, end - start)))
  const target = frac * total
  let acc = 0
  let nearest = -1
  let nearestDist = Infinity
  let transition = -1
  let transitionDist = Infinity
  for (let i = 1; i < chars.length; i += 1) {
    acc += charWidthEm(chars[i - 1])
    const dist = Math.abs(acc - target)
    if (dist < nearestDist) {
      nearestDist = dist
      nearest = i
    }
    const a = charClass(chars[i - 1])
    const b = charClass(chars[i])
    const isTransition = (a === 'han' && (b === 'digit' || b === 'latin')) || ((a === 'digit' || a === 'latin') && b === 'han')
    const afterPunct = a === 'punct' && ',.;:)]'.includes(chars[i - 1]) && b !== 'punct'
    if ((isTransition || afterPunct) && dist < transitionDist) {
      transitionDist = dist
      transition = i
    }
  }
  const tolerance = Math.max(0.9, (gap.end - gap.start) / emPx + 0.6)
  if (transition > 0 && transitionDist <= tolerance) return transition
  if (allowAnywhere && nearest > 0 && nearestDist <= 1.2) return nearest
  return -1
}

export interface LineTokens {
  tokens: OcrToken[]
  text: string
}

export function reflowLine(
  gray: GrayImage,
  line: RawLine,
  spacing: SpacingOptions = DEFAULT_SPACING
): LineTokens | null {
  const text = repairScriptSpaces(line.text.replace(/\s+/g, ' ').trim())
  if (!text || isNoiseToken(text)) return null
  const words = text.split(' ').filter((part) => part.length > 0)
  const boxH = Math.max(1, line.bbox.y1 - line.bbox.y0)
  const ink = measureLineInk(gray, line.bbox, boxH * 0.45, Math.round(boxH * 0.08))
  const y = ink ? ink.y0 + ink.top : line.bbox.y0
  const height = ink && ink.textHeight >= 4 ? ink.textHeight : boxH
  const emPx = Math.max(4, height / 0.96)
  let spans: TokenSpan[]
  let aligned = false
  if (ink && ink.textHeight >= 4) {
    const noise = Math.max(0, Math.floor(ink.textHeight * 0.03))
    const extent = inkExtent(ink, noise)
    const gaps = extent ? gapRuns(ink, noise).filter((gap) => gap.end - gap.start >= 1) : []
    if (extent) {
      const fit = alignTokens(words, gaps, extent.start, extent.end, emPx)
      spans = fit.spans.map((span) => ({ ...span }))
      aligned = fit.boundaries.length === spans.length - 1 && fit.fit !== Infinity
    } else {
      spans = proportionalSpans(words, line.bbox.x0, line.bbox.x1)
    }
  } else {
    spans = proportionalSpans(words, line.bbox.x0, line.bbox.x1)
  }
  if (aligned && spans.length > 1) {
    const merged: TokenSpan[] = [{ ...spans[0] }]
    for (let i = 1; i < spans.length; i += 1) {
      const prev = merged[merged.length - 1]
      const cur = spans[i]
      const gapW = (cur.start - prev.end) / emPx
      if (
        gapW < spacing.joinBelowEm &&
        isHangulOnly(prev.text) &&
        isHangulOnly(cur.text)
      ) {
        prev.text += cur.text
        prev.end = cur.end
      } else {
        merged.push({ ...cur })
      }
    }
    spans = merged
  }
  const tokens: OcrToken[] = []
  for (const span of spans) {
    if (!span.text || isNoiseToken(span.text)) continue
    tokens.push({
      text: span.text,
      x: span.start,
      y,
      width: Math.max(2, span.end - span.start),
      height
    })
  }
  if (tokens.length === 0) return null
  return { tokens, text: tokens.map((token) => token.text).join(' ') }
}

export function tokenizeLine(
  gray: GrayImage,
  line: RawLine,
  spacing: SpacingOptions = DEFAULT_SPACING
): LineTokens | null {
  const text = line.text.replace(/\s+/g, ' ').trim()
  if (!text) return null
  const words = text.split(' ')
  const boxH = Math.max(1, line.bbox.y1 - line.bbox.y0)
  const ink = measureLineInk(gray, line.bbox, boxH * 0.4, 0)
  if (!ink || ink.textHeight < 4) return null
  const emPx = ink.textHeight / 0.96
  const noise = Math.max(0, Math.floor(ink.textHeight * 0.03))
  const extent = inkExtent(ink, noise)
  if (!extent) return null
  const gaps = gapRuns(ink, noise).filter((g) => g.end - g.start >= 1)
  const y = ink.y0 + ink.top
  const height = ink.textHeight

  const aligned = alignTokens(words, gaps, extent.start, extent.end, emPx)
  let spans: TokenSpan[] = aligned.spans.map((s) => ({ ...s }))

  if (aligned.boundaries.length === spans.length - 1 && spans.length > 1) {
    const merged: TokenSpan[] = [spans[0]]
    for (let j = 1; j < spans.length; j += 1) {
      const prev = merged[merged.length - 1]
      const cur = spans[j]
      const gapW = (cur.start - prev.end) / emPx
      const a = lastChar(prev.text)
      const b = firstChar(cur.text)
      if (gapW < spacing.joinBelowEm && isHangul(a) && isHangul(b)) {
        prev.text += cur.text
        prev.end = cur.end
      } else {
        merged.push({ ...cur })
      }
    }
    spans = merged
  }

  const usedGap = new Set(aligned.boundaries)
  const extra: TokenSpan[] = []
  for (const span of spans) {
    const inside = gaps
      .map((g, idx) => ({ g, idx }))
      .filter(({ g, idx }) => !usedGap.has(idx) && g.start > span.start + emPx * 0.25 && g.end < span.end - emPx * 0.25)
      .filter(({ g }) => (g.end - g.start) / emPx >= spacing.splitAboveEm)
      .sort((a, b) => a.g.start - b.g.start)
    if (inside.length === 0 || aligned.fit === Infinity) {
      extra.push(span)
      continue
    }
    let remaining = { ...span }
    const pieces: TokenSpan[] = []
    for (const { g } of inside) {
      const gw = (g.end - g.start) / emPx
      const idx = splitIndexInToken(remaining.text, remaining.start, remaining.end, g, emPx, gw >= spacing.splitAnywhereEm)
      if (idx <= 0) continue
      const chars = Array.from(remaining.text)
      pieces.push({ text: chars.slice(0, idx).join(''), start: remaining.start, end: g.start })
      remaining = { text: chars.slice(idx).join(''), start: g.end, end: remaining.end }
    }
    pieces.push(remaining)
    extra.push(...pieces)
  }

  const tokens: OcrToken[] = []
  for (const span of extra) {
    if (isNoiseToken(span.text)) continue
    tokens.push({
      text: span.text,
      x: span.start,
      y,
      width: Math.max(2, span.end - span.start),
      height
    })
  }
  if (tokens.length === 0) return null
  return { tokens, text: tokens.map((t) => t.text).join(' ') }
}
