import { MAX_TEXT_FONT, MIN_TEXT_FONT, type OcrWord, type PageItem } from '../types'
import type { FontMatch } from './fontMatch'
import { sameLine } from './ocrSelect'

/**
 * Sizing shared by every text box that replaces recognized glyphs (수정하기, 찾기 → 모두 바꾸기):
 * an estimate from the word boxes right away, then the size measured from the glyph ink once matched.
 */

export function clampFontSize(size: number): number {
  return Math.max(MIN_TEXT_FONT, Math.min(MAX_TEXT_FONT, Math.round(size)))
}

export function medianHeight(list: OcrWord[]): number {
  const heights = list.map((word) => word.height).sort((a, b) => a - b)
  return heights[Math.floor(heights.length / 2)] || 16
}

/**
 * Font size in page units for words of this height. A PDF text layer gives each word the font's em box,
 * which is the font size itself; OCR boxes run about 1.16 em tall.
 */
export function fontForWordHeight(height: number, source?: PageItem['ocrSource']): number {
  return clampFontSize(source === 'pdf' ? height : height * 0.86)
}

/** Words of the page on the same line as the run, or the run itself when OCR split the line oddly. */
export function lineWordsOf(run: OcrWord[], page: PageItem): OcrWord[] {
  const line = (page.ocrWords ?? []).filter((word) => run.some((item) => sameLine(item, word)))
  return line.length >= run.length ? line : run
}

/** Size from the whole line's word boxes, before any glyph matching. */
export function estimatedFontSize(run: OcrWord[], page: PageItem): number {
  return fontForWordHeight(medianHeight(lineWordsOf(run, page)), page.ocrSource)
}

/**
 * Measured sizes further than this from the box estimate mean the glyph crop caught something else
 * (a stamp, a neighbouring row, shading); the estimate is kept instead.
 */
const MEASURED_MIN_RATIO = 0.7
const MEASURED_MAX_RATIO = 1.45

/**
 * Size for a matched box. A PDF text layer states the font size exactly (its em box); for OCR words the
 * size measured from the glyph ink is used when it agrees with the box height, else the box estimate.
 */
export function matchedFontSize(page: PageItem, run: OcrWord[], measured: number | null | undefined): number {
  const estimate = estimatedFontSize(run, page)
  if (page.ocrSource === 'pdf') return estimate
  if (!measured || !Number.isFinite(measured)) return estimate
  const ratio = measured / estimate
  return ratio >= MEASURED_MIN_RATIO && ratio <= MEASURED_MAX_RATIO ? clampFontSize(measured) : estimate
}

/** Family, weight and size for each run once matched; the default family and the estimate otherwise. */
export function matchedStyles(
  page: PageItem,
  runs: OcrWord[][],
  match: FontMatch | null,
  fallbackFamily: string
): { fontFamily: string; bold: boolean; fontSize: number }[] {
  return runs.map((run, index) => ({
    fontFamily: match?.family ?? fallbackFamily,
    bold: match?.bold ?? false,
    fontSize: matchedFontSize(page, run, match?.sizes[index])
  }))
}

/** Splits words into runs that sit together on one line, so text stays in its own table cell. */
export function wordRuns(list: OcrWord[]): OcrWord[][] {
  const runs: OcrWord[][] = []
  for (const word of list) {
    const run = runs[runs.length - 1]
    const last = run?.[run.length - 1]
    const gapLimit = last ? Math.max(4, Math.min(last.height, word.height) * 0.55) : 0
    const right = run ? Math.max(...run.map((item) => item.x + item.width)) : 0
    if (last && sameLine(last, word) && word.x <= right + gapLimit) run.push(word)
    else runs.push([word])
  }
  return runs
}
