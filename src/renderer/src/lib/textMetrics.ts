import type { TextOverlay } from '../types'

/** Text box inner padding in page units. Screen and export both use it. */
export const TEXT_PAD_X = 2
export const TEXT_PAD_Y = 2
export const TEXT_LINE_HEIGHT = 1.25

export const DEFAULT_FONT = 'Malgun Gothic'
const FONT_KEY = 'docuedit.lastFontFamily'

export function quoteFamily(family: string): string {
  return `"${family.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`
}

/** CSS / canvas font-family list for a text overlay. Screen and export must use the same one. */
export function fontStack(family: string): string {
  const name = family.trim() || DEFAULT_FONT
  return name === DEFAULT_FONT ? `${quoteFamily(name)}, sans-serif` : `${quoteFamily(name)}, ${quoteFamily(DEFAULT_FONT)}, sans-serif`
}

export function lastFontFamily(): string {
  try {
    return localStorage.getItem(FONT_KEY) || DEFAULT_FONT
  } catch {
    return DEFAULT_FONT
  }
}

export function rememberFontFamily(family: string): void {
  try {
    localStorage.setItem(FONT_KEY, family)
  } catch {
    /* storage unavailable */
  }
}

const ratioCache = new Map<string, number>()
let probe: CanvasRenderingContext2D | null = null

/**
 * Distance from the top of a CSS line box (line-height 1.25) to the alphabetic baseline,
 * as a fraction of font size. Matches how the browser lays out the textarea.
 */
function baselineRatio(family: string, bold: boolean): number {
  const key = `${family}|${bold ? 1 : 0}`
  const cached = ratioCache.get(key)
  if (cached !== undefined) return cached
  let ascent = 0.9
  let descent = 0.25
  try {
    probe ??= document.createElement('canvas').getContext('2d')
    if (probe) {
      probe.font = `${bold ? 'bold' : 'normal'} 100px ${fontStack(family)}`
      const metrics = probe.measureText('가Hg')
      if (metrics.fontBoundingBoxAscent > 0) ascent = metrics.fontBoundingBoxAscent / 100
      if (metrics.fontBoundingBoxDescent > 0) descent = metrics.fontBoundingBoxDescent / 100
    }
  } catch {
    /* keep defaults */
  }
  const ratio = TEXT_LINE_HEIGHT / 2 + (ascent - descent) / 2
  ratioCache.set(key, ratio)
  return ratio
}

/** Advance width of `text` as the text box draws it, in page units. */
export function measureTextWidth(text: string, fontSize: number, family: string, bold: boolean): number {
  try {
    probe ??= document.createElement('canvas').getContext('2d')
    if (probe) {
      probe.font = `${bold ? 'bold' : 'normal'} 100px ${fontStack(family || DEFAULT_FONT)}`
      return (probe.measureText(text).width / 100) * fontSize
    }
  } catch {
    /* fall through */
  }
  return Array.from(text).length * fontSize
}

export function baselineOffset(fontSize: number, family: string, bold: boolean): number {
  return fontSize * baselineRatio(family || DEFAULT_FONT, bold)
}

/** Offset from overlay top to the first line's baseline, in page units. */
export function overlayBaseline(overlay: Pick<TextOverlay, 'fontSize' | 'fontFamily' | 'bold'>): number {
  return TEXT_PAD_Y + baselineOffset(overlay.fontSize, overlay.fontFamily, overlay.bold)
}
