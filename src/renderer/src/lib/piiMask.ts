import type { EraseOverlay, OcrWord, PageItem, PiiKind } from '../types'
import { sameLine, sortReadingOrder } from './ocrSelect'

export interface MaskBox {
  x: number
  y: number
  width: number
  height: number
}

const SEP_CHAR_RE = /^[-–—_.~·•∙ㆍ]$/
const LEADING_SEP_RE = /^[-–—_.~·•∙ㆍ]+/
const TRAILING_SEP_RE = /[-–—_.~·•∙ㆍ]+$/
const OUTER_PUNCT_RE = /^[.,()[\]{}<>:;"'“”‘’]+|[.,()[\]{}<>:;"'“”‘’]+$/g

function stripOuterPunct(text: string): string {
  return text.replace(OUTER_PUNCT_RE, '')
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

function unionBoxes(boxes: MaskBox[]): MaskBox {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const b of boxes) {
    if (b.x < left) left = b.x
    if (b.y < top) top = b.y
    if (b.x + b.width > right) right = b.x + b.width
    if (b.y + b.height > bottom) bottom = b.y + b.height
  }
  return { x: left, y: top, width: Math.max(2, right - left), height: Math.max(2, bottom - top) }
}

/** Rough glyph width in em. Hangul is about twice as wide as a digit, so counting characters misplaces the box. */
export function textEm(text: string): number {
  let em = 0
  for (const ch of text) {
    if (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uff60]/.test(ch)) em += 0.92
    else if (/[.,:;'"|!()[\]\s·-]/.test(ch)) em += 0.34
    else em += 0.55
  }
  return em
}

function subWordBox(word: OcrWord, startIndex: number, matchLen: number): MaskBox {
  const total = Math.max(0.1, textEm(word.text))
  const before = textEm(word.text.slice(0, startIndex))
  const matched = textEm(word.text.slice(startIndex, startIndex + matchLen))
  // Fonts differ, so reach a third of a digit past the estimate on sides that touch other characters.
  const slack = 0.18
  const from = startIndex > 0 ? Math.max(0, before - slack) : 0
  const to = startIndex + matchLen < word.text.length ? Math.min(total, before + matched + slack) : total
  const startRatio = Math.min(1, from / total)
  const widthRatio = Math.max(0.05, Math.min(1 - startRatio, (to - from) / total))
  return {
    x: word.x + word.width * startRatio,
    y: word.y,
    width: Math.max(4, word.width * widthRatio),
    height: word.height
  }
}

function adjacentGapOk(a: OcrWord, b: OcrWord, maxEmMultiplier = 1.8): boolean {
  if (!sameLine(a, b)) return false
  const gap = b.x - (a.x + a.width)
  const em = Math.max(4, Math.min(a.height, b.height))
  return gap >= -em * 0.5 && gap <= em * maxEmMultiplier
}

function groupLines(words: OcrWord[]): OcrWord[][] {
  const ordered = sortReadingOrder(words)
  const lines: OcrWord[][] = []
  for (const w of ordered) {
    const lastLine = lines[lines.length - 1]
    if (lastLine && sameLine(lastLine[lastLine.length - 1], w)) {
      lastLine.push(w)
    } else {
      lines.push([w])
    }
  }
  return lines
}

function isPhoneString(normalized: string): boolean {
  if (/^01[016789]-\d{3,4}-\d{4}$/.test(normalized)) return true
  if (/^01[016789]\d{7,8}$/.test(normalized)) return true
  if (/^02-\d{3,4}-\d{4}$/.test(normalized)) return true
  if (/^0[3-6]\d-\d{3,4}-\d{4}$/.test(normalized)) return true
  if (/^070-\d{3,4}-\d{4}$/.test(normalized)) return true
  return false
}

function isBizNoString(normalized: string): boolean {
  return /^\d{3}-\d{2}-\d{5}$/.test(normalized)
}

function isRrnString(normalized: string): boolean {
  const m = normalized.match(/^(\d{6})-?([1-8]\d{6})$/)
  return Boolean(m && validBirthPrefix(m[1]) && validBackSeven(m[2]))
}

function isAccountString(normalized: string): boolean {
  if (!/^\d{2,6}(?:-\d{1,7}){2,3}$/.test(normalized)) return false
  const digits = normalized.replace(/-/g, '')
  if (digits.length < 10 || digits.length > 14) return false
  if (isPhoneString(normalized)) return false
  if (isBizNoString(normalized)) return false
  if (isRrnString(normalized)) return false
  return true
}

function normalizeHyphenated(raw: string): string {
  return raw
    .replace(/[–—_.~·•∙ㆍ]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function detectRrnOnLine(line: OcrWord[], used: Set<number>, pageW: number, pageH: number): MaskBox[] {
  const boxes: MaskBox[] = []

  for (let i = 0; i < line.length; i += 1) {
    if (used.has(i)) continue
    const w = line[i]

    // Case 1: Single token containing full RRN (e.g. "950718-1110117" or "주민번호:950718-1110117")
    const singleMatch = w.text.match(/(\d{6})[-–—_.~·•∙ㆍ]?([1-8]\d{6})(?!\d)/)
    if (singleMatch && validBirthPrefix(singleMatch[1]) && validBackSeven(singleMatch[2])) {
      const fullIdx = singleMatch.index ?? 0
      const backStart = fullIdx + singleMatch[0].length - singleMatch[2].length
      boxes.push(padBox(subWordBox(w, backStart, singleMatch[2].length), pageW, pageH))
      used.add(i)
      continue
    }

    // Case 1b: Single token prefix + partial back digits (e.g. "950718-111" + "0117")
    const splitHead = w.text.match(/(\d{6})[-–—_.~·•∙ㆍ]?([1-8]\d{0,5})$/)
    if (splitHead && validBirthPrefix(splitHead[1])) {
      let backDigits = splitHead[2]
      const headBackStart = (splitHead.index ?? 0) + splitHead[0].length - splitHead[2].length
      const backParts: MaskBox[] = [subWordBox(w, headBackStart, splitHead[2].length)]
      const consumed = [i]
      let cursor = i
      while (backDigits.length < 7 && cursor + 1 < line.length && consumed.length < 5) {
        const nxt = line[cursor + 1]
        if (used.has(cursor + 1) || !adjacentGapOk(line[cursor], nxt, 1.8)) break
        const clean = stripOuterPunct(nxt.text)
        if (!/^\d+$/.test(clean)) break
        backDigits += clean
        backParts.push({ x: nxt.x, y: nxt.y, width: nxt.width, height: nxt.height })
        consumed.push(cursor + 1)
        cursor += 1
      }
      if (backDigits.length === 7 && validBackSeven(backDigits)) {
        boxes.push(padBox(unionBoxes(backParts), pageW, pageH))
        for (const idx of consumed) used.add(idx)
        continue
      }
    }

    // Case 2..4: Prefix token "YYMMDD" or "YYMMDD-" followed by optional separator token
    // and 1..3 back-digit tokens totaling 7 digits (e.g. "950718" + "-" + "111" + "0117",
    // "950718-" + "111" + "0117", "950718" + "~" + "1110117", "950718" + "1110117").
    const cleanFirst = stripOuterPunct(w.text)
    const firstCore = cleanFirst.replace(TRAILING_SEP_RE, '')
    if (!validBirthPrefix(firstCore)) continue

    let cursor = i
    const consumed: number[] = [i]
    const hadTrailingSep = cleanFirst.length > firstCore.length

    // Optional standalone separator token ("-", "~", "·", etc.)
    if (!hadTrailingSep && cursor + 1 < line.length && !used.has(cursor + 1)) {
      const maybeSep = line[cursor + 1]
      if (adjacentGapOk(line[cursor], maybeSep, 1.5) && SEP_CHAR_RE.test(maybeSep.text.trim())) {
        consumed.push(cursor + 1)
        cursor += 1
      }
    }

    let backDigits = ''
    const backBoxes: MaskBox[] = []
    let chunks = 0

    while (backDigits.length < 7 && cursor + 1 < line.length && chunks < 3) {
      const nxt = line[cursor + 1]
      if (used.has(cursor + 1) || !adjacentGapOk(line[cursor], nxt, 1.8)) break
      const rawClean = stripOuterPunct(nxt.text)
      const digitsOnly = chunks === 0 ? rawClean.replace(LEADING_SEP_RE, '') : rawClean
      if (!/^\d+$/.test(digitsOnly)) break
      if (backDigits.length + digitsOnly.length > 7) break

      if (chunks === 0 && rawClean.length > digitsOnly.length) {
        const idxInRaw = nxt.text.indexOf(digitsOnly)
        backBoxes.push(subWordBox(nxt, Math.max(0, idxInRaw), digitsOnly.length))
      } else {
        backBoxes.push({ x: nxt.x, y: nxt.y, width: nxt.width, height: nxt.height })
      }
      backDigits += digitsOnly
      consumed.push(cursor + 1)
      cursor += 1
      chunks += 1
    }

    if (backDigits.length === 7 && validBackSeven(backDigits) && backBoxes.length > 0) {
      boxes.push(padBox(unionBoxes(backBoxes), pageW, pageH))
      for (const idx of consumed) used.add(idx)
    }
  }

  return boxes
}

function joinTokensForPattern(tokens: OcrWord[]): string {
  let out = ''
  for (let k = 0; k < tokens.length; k += 1) {
    const part = stripOuterPunct(tokens[k].text)
    if (!part) return ''
    if (k === 0) {
      out = part
    } else if (SEP_CHAR_RE.test(part) || /[-–—_.~·•∙ㆍ]$/.test(out) || /^[-–—_.~·•∙ㆍ]/.test(part)) {
      out += part
    } else {
      out += '-' + part
    }
  }
  return out
}

function extendsNumericChain(line: OcrWord[], start: number, end: number): boolean {
  if (start > 0) {
    const prev = line[start - 1]
    if (adjacentGapOk(prev, line[start], 1.2)) {
      const pt = stripOuterPunct(prev.text)
      const st = stripOuterPunct(line[start].text)
      if (
        (/[-–—]$/.test(pt) && /^\d/.test(st)) ||
        (/\d$/.test(pt) && /^[-–—]/.test(st)) ||
        (SEP_CHAR_RE.test(pt) && start >= 2 && adjacentGapOk(line[start - 2], prev, 1.2) && /\d$/.test(stripOuterPunct(line[start - 2].text)))
      ) {
        return true
      }
    }
  }
  if (end + 1 < line.length) {
    const nxt = line[end + 1]
    const last = line[end]
    if (adjacentGapOk(last, nxt, 1.2)) {
      const lt = stripOuterPunct(last.text)
      const nt = stripOuterPunct(nxt.text)
      if (
        (/[-–—]$/.test(lt) && /^\d/.test(nt)) ||
        (/\d$/.test(lt) && /^[-–—]\d/.test(nt)) ||
        (SEP_CHAR_RE.test(nt) && end + 2 < line.length && adjacentGapOk(nxt, line[end + 2], 1.2) && /^\d/.test(stripOuterPunct(line[end + 2].text)))
      ) {
        return true
      }
    }
  }
  return false
}

function detectBizNoOnLine(line: OcrWord[], used: Set<number>, pageW: number, pageH: number): MaskBox[] {
  const boxes: MaskBox[] = []
  for (let i = 0; i < line.length; i += 1) {
    if (used.has(i)) continue
    // Single-token inline match (e.g. "사업자번호:123-45-67890")
    const inline = line[i].text.match(/(?<![\d\-–—])(\d{3}[-–—]\d{2}[-–—]\d{5})(?![\d\-–—])/)
    if (inline && !extendsNumericChain(line, i, i)) {
      boxes.push(padBox(subWordBox(line[i], inline.index ?? 0, inline[0].length), pageW, pageH))
      used.add(i)
      continue
    }

    // Multi-token 2..5
    for (let len = 5; len >= 2; len -= 1) {
      const end = i + len - 1
      if (end >= line.length) continue
      let blocked = false
      for (let k = i; k <= end; k += 1) {
        if (used.has(k) || (k > i && !adjacentGapOk(line[k - 1], line[k], 1.5))) {
          blocked = true
          break
        }
      }
      if (blocked || extendsNumericChain(line, i, end)) continue
      const joined = joinTokensForPattern(line.slice(i, end + 1))
      const normalized = normalizeHyphenated(joined)
      if (isBizNoString(normalized)) {
        const span = line.slice(i, end + 1).map((w) => ({ x: w.x, y: w.y, width: w.width, height: w.height }))
        boxes.push(padBox(unionBoxes(span), pageW, pageH))
        for (let k = i; k <= end; k += 1) used.add(k)
        break
      }
    }
  }
  return boxes
}

function detectPhoneOnLine(line: OcrWord[], used: Set<number>, pageW: number, pageH: number): MaskBox[] {
  const boxes: MaskBox[] = []
  const inlinePhoneRe = /(?<![\d\-–—])((?:01[016789][-–—.]?\d{3,4}[-–—.]?\d{4})|(?:(?:02|0[3-6]\d|070)[-–—.]\d{3,4}[-–—.]\d{4}))(?![\d\-–—])/

  for (let i = 0; i < line.length; i += 1) {
    if (used.has(i)) continue

    // Single token (including prefixed like "TEL:010-1234-5678" or "(02)1234-5678")
    const rawText = line[i].text
    const parenFixed = rawText.replace(/^\((02|0[3-6]\d|070)\)/, '$1-')
    const single = parenFixed.match(inlinePhoneRe)
    if (single) {
      const start = Math.max(0, rawText.indexOf(single[1].slice(-4)) - (single[1].length - 4))
      boxes.push(padBox(subWordBox(line[i], start, Math.min(rawText.length - start, single[1].length + (rawText.length - parenFixed.length))), pageW, pageH))
      used.add(i)
      continue
    }

    // Multi-token 2..5
    for (let len = 5; len >= 2; len -= 1) {
      const end = i + len - 1
      if (end >= line.length) continue
      let blocked = false
      for (let k = i; k <= end; k += 1) {
        if (used.has(k) || (k > i && !adjacentGapOk(line[k - 1], line[k], 1.6))) {
          blocked = true
          break
        }
      }
      if (blocked || extendsNumericChain(line, i, end)) continue
      const tokens = line.slice(i, end + 1)
      // Must consist only of digits, parens, and phone separators
      if (!tokens.every((t) => /^[()\d\-–—.\s]+$/.test(stripOuterPunct(t.text).replace(/[()]/g, '')))) continue
      const joined = tokens
        .map((t) => t.text.replace(/[()]/g, '').replace(/^[,.;:]+|[,.;:]+$/g, ''))
        .join('-')
      const normalized = normalizeHyphenated(joined)
      if (isPhoneString(normalized)) {
        const span = tokens.map((w) => ({ x: w.x, y: w.y, width: w.width, height: w.height }))
        boxes.push(padBox(unionBoxes(span), pageW, pageH))
        for (let k = i; k <= end; k += 1) used.add(k)
        break
      }
    }
  }
  return boxes
}

function detectAccountOnLine(line: OcrWord[], used: Set<number>, pageW: number, pageH: number): MaskBox[] {
  const boxes: MaskBox[] = []
  const inlineAccountRe = /(?<![\d\-–—])(\d{2,6}(?:[-–—]\d{1,7}){2,3})(?![\d\-–—])/

  for (let i = 0; i < line.length; i += 1) {
    if (used.has(i)) continue

    const single = line[i].text.match(inlineAccountRe)
    if (single) {
      const normalized = normalizeHyphenated(single[1])
      if (isAccountString(normalized) && !extendsNumericChain(line, i, i)) {
        boxes.push(padBox(subWordBox(line[i], single.index ?? 0, single[1].length), pageW, pageH))
        used.add(i)
        continue
      }
    }

    // Multi-token 2..5 (must explicitly include at least 2 hyphen/dash separators across tokens)
    for (let len = 5; len >= 2; len -= 1) {
      const end = i + len - 1
      if (end >= line.length) continue
      let blocked = false
      for (let k = i; k <= end; k += 1) {
        if (used.has(k) || (k > i && !adjacentGapOk(line[k - 1], line[k], 1.5))) {
          blocked = true
          break
        }
      }
      if (blocked || extendsNumericChain(line, i, end)) continue
      const tokens = line.slice(i, end + 1)
      const rawJoined = tokens.map((t) => stripOuterPunct(t.text)).join('')
      if (!/^[\d\-–—]+$/.test(rawJoined)) continue
      const hyphenCount = (rawJoined.match(/[-–—]/g) ?? []).length
      if (hyphenCount < 2 || hyphenCount > 3) continue
      const normalized = normalizeHyphenated(rawJoined)
      if (isAccountString(normalized)) {
        const span = tokens.map((w) => ({ x: w.x, y: w.y, width: w.width, height: w.height }))
        boxes.push(padBox(unionBoxes(span), pageW, pageH))
        for (let k = i; k <= end; k += 1) used.add(k)
        break
      }
    }
  }
  return boxes
}

function detectEmailOnLine(line: OcrWord[], used: Set<number>, pageW: number, pageH: number): MaskBox[] {
  const boxes: MaskBox[] = []
  const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/

  for (let i = 0; i < line.length; i += 1) {
    if (used.has(i)) continue

    const single = line[i].text.match(emailRe)
    if (single) {
      boxes.push(padBox(subWordBox(line[i], single.index ?? 0, single[0].length), pageW, pageH))
      used.add(i)
      continue
    }

    // Split email across 2..3 adjacent tokens (e.g. "user" + "@domain.com" or "user" + "@" + "domain.com")
    for (let len = 3; len >= 2; len -= 1) {
      const end = i + len - 1
      if (end >= line.length) continue
      let blocked = false
      for (let k = i; k <= end; k += 1) {
        if (used.has(k) || (k > i && !adjacentGapOk(line[k - 1], line[k], 1.2))) {
          blocked = true
          break
        }
      }
      if (blocked) continue
      const joined = line
        .slice(i, end + 1)
        .map((w) => stripOuterPunct(w.text))
        .join('')
      if (joined.includes('@') && new RegExp(`^${emailRe.source}$`).test(joined)) {
        const span = line.slice(i, end + 1).map((w) => ({ x: w.x, y: w.y, width: w.width, height: w.height }))
        boxes.push(padBox(unionBoxes(span), pageW, pageH))
        for (let k = i; k <= end; k += 1) used.add(k)
        break
      }
    }
  }
  return boxes
}

/**
 * Finds bounding boxes for requested PII categories across OCR words on a page.
 */
export function findPiiBoxes(
  words: OcrWord[],
  kinds: PiiKind[],
  pageW: number,
  pageH: number
): MaskBox[] {
  if (!words.length || !kinds.length) return []
  const kindSet = new Set<PiiKind>(kinds)
  const lines = groupLines(words)
  const boxes: MaskBox[] = []

  for (const line of lines) {
    const used = new Set<number>()
    if (kindSet.has('rrn')) {
      boxes.push(...detectRrnOnLine(line, used, pageW, pageH))
    }
    if (kindSet.has('bizno')) {
      boxes.push(...detectBizNoOnLine(line, used, pageW, pageH))
    }
    if (kindSet.has('phone')) {
      boxes.push(...detectPhoneOnLine(line, used, pageW, pageH))
    }
    if (kindSet.has('account')) {
      boxes.push(...detectAccountOnLine(line, used, pageW, pageH))
    }
    if (kindSet.has('email')) {
      boxes.push(...detectEmailOnLine(line, used, pageW, pageH))
    }
  }

  return boxes
}

export function makePiiMaskOverlays(
  words: OcrWord[],
  kinds: PiiKind[],
  pageW: number,
  pageH: number,
  color = '#111111'
): EraseOverlay[] {
  return findPiiBoxes(words, kinds, pageW, pageH).map((box) => ({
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

/**
 * True when a rectangle hides at least about one digit of the word. The whole word counts as hidden,
 * because "주민등록번호:950718-1110117" is one word with only its last seven digits covered.
 */
export function wordHiddenBy(word: OcrWord, rect: MaskBox): boolean {
  const overlapX = Math.min(word.x + word.width, rect.x + rect.width) - Math.max(word.x, rect.x)
  const overlapY = Math.min(word.y + word.height, rect.y + rect.height) - Math.max(word.y, rect.y)
  if (overlapX <= 0 || overlapY <= 0) return false
  return overlapY >= word.height * 0.35 && overlapX >= Math.min(word.width * 0.35, word.height * 0.4)
}

/** Used to strip masked text from `ocrWords` so redacted values cannot be copied, searched, or exported. */
export function wordsInsideRects(words: OcrWord[], rects: MaskBox[]): OcrWord[] {
  if (!words.length || !rects.length) return []
  return words.filter((word) => rects.some((rect) => wordHiddenBy(word, rect)))
}

/**
 * The page's recognized words without the ones under a mask right now. Copy and search read these, so a
 * mask that was moved, or placed before recognition finished, still hides its text.
 */
export function visibleWords(page: Pick<PageItem, 'ocrWords' | 'overlays'>): OcrWord[] {
  const words = page.ocrWords ?? []
  const masks = page.overlays.filter((overlay) => overlay.type === 'erase' && overlay.mask)
  if (!masks.length) return words
  return words.filter((word) => !masks.some((mask) => wordHiddenBy(word, mask)))
}
