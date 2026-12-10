import type { OcrWord } from '../types'

export interface OcrBox {
  x: number
  y: number
  width: number
  height: number
}

function centerY(box: OcrBox): number {
  return box.y + box.height / 2
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function hasLineIds(words: OcrWord[]): boolean {
  return words.length > 0 && words.every((word) => Number.isFinite(word.line))
}

export function sameLine(a: OcrWord, b: OcrWord): boolean {
  if (Number.isFinite(a.line) && Number.isFinite(b.line)) return a.line === b.line
  const limit = Math.max(6, Math.min(a.height, b.height) * 0.45)
  return Math.abs(centerY(a) - centerY(b)) <= limit
}

export function sortReadingOrder(words: OcrWord[]): OcrWord[] {
  if (words.length <= 1) return words.map((word) => ({ ...word, line: word.line ?? 0 }))
  if (hasLineIds(words)) {
    return words
      .slice()
      .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.x - b.x)
      .map((word) => ({ ...word }))
  }
  const heights = median(words.map((word) => word.height))
  const gap = Math.max(8, heights * 0.5)
  const pending = words
    .map((word) => ({ word, cy: centerY(word) }))
    .sort((a, b) => a.cy - b.cy || a.word.x - b.word.x)
  const lines: OcrWord[][] = []
  for (const item of pending) {
    const line = lines[lines.length - 1]
    if (!line) {
      lines.push([{ ...item.word }])
      continue
    }
    const lineCy = line.reduce((sum, word) => sum + centerY(word), 0) / line.length
    if (Math.abs(item.cy - lineCy) <= gap) line.push({ ...item.word })
    else lines.push([{ ...item.word }])
  }
  const ordered: OcrWord[] = []
  lines.forEach((line, index) => {
    line.sort((a, b) => a.x - b.x)
    for (const word of line) ordered.push({ ...word, line: index })
  })
  return ordered
}

function padFor(word: OcrWord, words: OcrWord[]): { x: number; y: number } {
  const limit = Math.max(2, Math.min(word.width, word.height) * 0.18)
  let yPad = limit
  const bottom = word.y + word.height
  for (const other of words) {
    if (other === word) continue
    const otherBottom = other.y + other.height
    if (other.y >= bottom) yPad = Math.min(yPad, Math.max(0, other.y - bottom) * 0.4)
    else if (word.y >= otherBottom) yPad = Math.min(yPad, Math.max(0, word.y - otherBottom) * 0.4)
  }
  return { x: limit, y: Math.max(1, yPad) }
}

function containsPoint(word: OcrWord, words: OcrWord[], x: number, y: number): boolean {
  const pad = padFor(word, words)
  return x >= word.x - pad.x && x <= word.x + word.width + pad.x && y >= word.y - pad.y && y <= word.y + word.height + pad.y
}

export function wordAtPoint(words: OcrWord[], x: number, y: number): number {
  return wordIndexAtCaret(words, x, y)
}

export function wordIndexAtCaret(words: OcrWord[], x: number, y: number): number {
  let best = -1
  let bestArea = Infinity
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]
    if (!containsPoint(word, words, x, y)) continue
    const area = word.width * word.height
    if (area < bestArea) {
      best = i
      bestArea = area
    }
  }
  return best
}

export interface TextSelection {
  from: number
  to: number
  x0?: number
  y0?: number
  x1?: number
  y1?: number
}

function overlapsDrag(word: OcrWord, left: number, top: number, right: number, bottom: number): boolean {
  const pad = Math.max(1, Math.min(word.width, word.height) * 0.08)
  return word.x <= right + pad && word.x + word.width >= left - pad && word.y <= bottom + pad && word.y + word.height >= top - pad
}

export function wordsForSelection(words: OcrWord[], sel: TextSelection): OcrWord[] {
  if (!Number.isFinite(sel.x0) || !Number.isFinite(sel.y0) || !Number.isFinite(sel.x1) || !Number.isFinite(sel.y1)) {
    const from = Math.min(sel.from, sel.to)
    const to = Math.max(sel.from, sel.to)
    if (from < 0 || to < from || from >= words.length) return []
    return words.slice(from, Math.min(words.length, to + 1))
  }
  const left = Math.min(sel.x0 as number, sel.x1 as number)
  const right = Math.max(sel.x0 as number, sel.x1 as number)
  const top = Math.min(sel.y0 as number, sel.y1 as number)
  const bottom = Math.max(sel.y0 as number, sel.y1 as number)
  return words.filter((word) => overlapsDrag(word, left, top, right, bottom))
}

export function selectionFromDrag(
  words: OcrWord[],
  originX: number,
  originY: number,
  x: number,
  y: number,
  startIndex = -1
): TextSelection | null {
  if (words.length === 0) return null
  const start = startIndex >= 0 ? startIndex : wordIndexAtCaret(words, originX, originY)
  if (start < 0) return null
  const end = wordIndexAtCaret(words, x, y)
  return {
    from: start,
    to: end >= 0 ? end : start,
    x0: originX,
    y0: originY,
    x1: x,
    y1: y
  }
}

export function joinWords(words: OcrWord[]): string {
  if (words.length === 0) return ''
  let text = words[0].text
  for (let i = 1; i < words.length; i += 1) {
    const prev = words[i - 1]
    const cur = words[i]
    if (!sameLine(prev, cur)) {
      text += `\n${cur.text}`
      continue
    }
    if (cur.space !== undefined) {
      text += cur.space ? ` ${cur.text}` : cur.text
      continue
    }
    const gap = cur.x - (prev.x + prev.width)
    const em = Math.max(4, Math.min(prev.height, cur.height))
    const prevHangul = /^[가-힣]+$/.test(prev.text)
    const curHangul = /^[가-힣]+$/.test(cur.text)
    const prevDigits = /^\d+$/.test(prev.text)
    const curDigits = /^\d+$/.test(cur.text)
    if ((prevDigits && curHangul) || (prevHangul && curDigits)) {
      const unit = prevDigits && /^[동호층번가]$/.test(cur.text) && gap <= em * 0.55
      text += unit ? cur.text : ` ${cur.text}`
      continue
    }
    const name = prevHangul && curHangul && /^[가-힣]$/.test(prev.text) && /^[가-힣]{2,3}$/.test(cur.text)
    const tight = gap <= em * (name ? 0.85 : prevHangul && curHangul ? 0.5 : 0.22)
    text += tight ? cur.text : ` ${cur.text}`
  }
  return text
}

export function mergeLineRects(words: OcrWord[]): OcrBox[] {
  const rects: Array<OcrBox & { line?: number }> = []
  for (const word of words) {
    const last = rects[rects.length - 1]
    const gapLimit = last ? Math.max(4, Math.min(last.height, word.height) * 0.55) : 0
    if (last && sameLine({ ...last, text: '', line: last.line }, word) && word.x <= last.x + last.width + gapLimit) {
      const x = Math.min(last.x, word.x)
      const y = Math.min(last.y, word.y)
      const right = Math.max(last.x + last.width, word.x + word.width)
      const bottom = Math.max(last.y + last.height, word.y + word.height)
      last.x = x
      last.y = y
      last.width = right - x
      last.height = bottom - y
    } else {
      rects.push({ x: word.x, y: word.y, width: word.width, height: word.height, line: word.line })
    }
  }
  return rects
}
