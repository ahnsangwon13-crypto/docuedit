import type { EraseOverlay, OcrWord } from '../types'
import { sameLine, sortReadingOrder } from './ocrSelect'

export interface MaskBox {
  x: number
  y: number
  width: number
  height: number
}

function validBirthPrefix(six: string): boolean {
  if (!/^\d{6}$/.test(six)) return false
  const mm = Number(six.slice(2, 4))
  const dd = Number(six.slice(4, 6))
  return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31
}

function validBackSeven(seven: string): boolean {
  return /^[1-8]\d{6}$/.test(seven)
}

function padBox(box: MaskBox, pageW: number, pageH: number): MaskBox {
  const px = Math.max(2, box.height * 0.08)
  const py = Math.max(1.5, box.height * 0.08)
  const x = Math.max(0, box.x - px)
  const y = Math.max(0, box.y - py)
  const right = Math.min(pageW, box.x + box.width + px)
  const bottom = Math.min(pageH, box.y + box.height + py)
  return { x, y, width: Math.max(4, right - x), height: Math.max(4, bottom - y) }
}

/**
 * Finds the trailing 7-digit portion of Korean resident registration numbers (YYMMDD-XXXXXXX)
 * across single or split OCR words so they can be masked in one click.
 */
export function findRrnBackBoxes(words: OcrWord[], pageW: number, pageH: number): MaskBox[] {
  if (!words.length) return []
  const ordered = sortReadingOrder(words)
  const boxes: MaskBox[] = []
  const used = new Set<number>()

  for (let i = 0; i < ordered.length; i += 1) {
    if (used.has(i)) continue
    const w = ordered[i]
    const clean = w.text.replace(/[.,()[\]]/g, '')

    // Case 1: single token like "880824-1670413" or "8808241670413"
    const single = clean.match(/^(\d{6})[-–—_.]?([1-8]\d{6})$/)
    if (single && validBirthPrefix(single[1]) && validBackSeven(single[2])) {
      const len = Math.max(1, clean.length)
      const backRatio = single[2].length / len
      const backWidth = w.width * backRatio
      boxes.push(padBox({ x: w.x + w.width - backWidth, y: w.y, width: backWidth, height: w.height }, pageW, pageH))
      used.add(i)
      continue
    }

    // Case 2: two adjacent tokens ("880824-" + "1670413" or "880824" + "-1670413" or "880824" + "1670413")
    const next = ordered[i + 1]
    if (next && !used.has(i + 1) && sameLine(w, next)) {
      const gap = next.x - (w.x + w.width)
      const em = Math.max(4, Math.min(w.height, next.height))
      if (gap >= -em * 0.4 && gap <= em * 1.6) {
        const a = clean.replace(/[-–—_.]$/, '')
        const bRaw = next.text.replace(/[.,()[\]]/g, '')
        const b = bRaw.replace(/^[-–—_.]/, '')
        if (validBirthPrefix(a) && validBackSeven(b)) {
          const hadLeadingDash = bRaw.length > b.length
          const backRatio = hadLeadingDash ? b.length / Math.max(1, bRaw.length) : 1
          const backWidth = next.width * backRatio
          boxes.push(
            padBox({ x: next.x + next.width - backWidth, y: next.y, width: backWidth, height: next.height }, pageW, pageH)
          )
          used.add(i)
          used.add(i + 1)
          continue
        }
      }
    }

    // Case 3: three adjacent tokens ("880824" + "-" + "1670413")
    const third = ordered[i + 2]
    if (next && third && !used.has(i + 1) && !used.has(i + 2) && sameLine(w, next) && sameLine(next, third)) {
      const em = Math.max(4, Math.min(w.height, third.height))
      const gap1 = next.x - (w.x + w.width)
      const gap2 = third.x - (next.x + next.width)
      if (gap1 <= em * 1.2 && gap2 <= em * 1.2 && validBirthPrefix(clean) && /^[-–—_.]$/.test(next.text.trim())) {
        const c = third.text.replace(/[.,()[\]]/g, '')
        if (validBackSeven(c)) {
          boxes.push(padBox({ x: third.x, y: third.y, width: third.width, height: third.height }, pageW, pageH))
          used.add(i)
          used.add(i + 1)
          used.add(i + 2)
        }
      }
    }
  }

  return boxes
}

export function makeRrnMaskOverlays(words: OcrWord[], pageW: number, pageH: number, color = '#111111'): EraseOverlay[] {
  return findRrnBackBoxes(words, pageW, pageH).map((box) => ({
    id: crypto.randomUUID(),
    type: 'erase',
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    color,
    mask: true
  }))
}
