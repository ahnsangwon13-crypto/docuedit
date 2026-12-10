import type { OcrWord } from '../types'
import gazetteer from './gazetteer.json' with { type: 'json' }

/** Bump when place correction or the Windows OCR page reading changes so older win/tess pages are read again once. */
export const OCR_REVISION = 6

const ADMIN = new Set(gazetteer.admin)
const ROADS = new Set(gazetteer.roads)
const KNOWN = new Set([...ADMIN, ...ROADS])

const CONFUSION = new Map<string, Set<string>>()
for (const group of [
  ['광', '팡'],
  ['로', '뢰', '료'],
  ['시', '씨'],
  ['길', '킬'],
  ['번', '변'],
  ['동', '등'],
  ['남', '람'],
  ['북', '복'],
  ['서', '석'],
  ['산', '신']
]) {
  const set = new Set(group)
  for (const item of group) CONFUSION.set(item, set)
}

const CHO_COUNT = 19
const JUNG_COUNT = 21
const JONG_COUNT = 28

function graphemes(text: string): string[] {
  return Array.from(text)
}

function isHangulSyllable(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return code >= 0xac00 && code <= 0xd7a3
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

function jamoDistance(a: string, b: string): number | null {
  if (!isHangulSyllable(a) || !isHangulSyllable(b)) return null
  const an = (a.codePointAt(0) ?? 0) - 0xac00
  const bn = (b.codePointAt(0) ?? 0) - 0xac00
  const aCho = Math.floor(an / (JUNG_COUNT * JONG_COUNT))
  const bCho = Math.floor(bn / (JUNG_COUNT * JONG_COUNT))
  const aJung = Math.floor((an % (JUNG_COUNT * JONG_COUNT)) / JONG_COUNT)
  const bJung = Math.floor((bn % (JUNG_COUNT * JONG_COUNT)) / JONG_COUNT)
  const aJong = an % JONG_COUNT
  const bJong = bn % JONG_COUNT
  let distance = 0
  if (aCho !== bCho) distance += 1
  if (aJung !== bJung) distance += 1
  if (aJong !== bJong) distance += 1
  return distance
}

function subCost(a: string, b: string, roadsOnly: boolean): number {
  if (a === b) return 0
  if (CONFUSION.get(a)?.has(b)) return 0.35
  // A road name must not be swapped for a different road. 사송로 and 사직로 share no stroke confusion.
  if (roadsOnly) return 2
  const jamo = jamoDistance(a, b)
  if (jamo === 1) return 0.7
  return 2
}

function matchCost(token: string, candidate: string, roadsOnly: boolean): number {
  const a = graphemes(token)
  const b = graphemes(candidate)
  if (b.length < a.length || b.length > a.length + 1) return Infinity
  const inf = 99
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(inf))
  dp[0][0] = 0
  for (let i = 0; i <= a.length; i += 1) {
    for (let j = 0; j <= b.length; j += 1) {
      const cur = dp[i][j]
      if (cur >= inf) continue
      if (i < a.length && j < b.length) {
        dp[i + 1][j + 1] = Math.min(dp[i + 1][j + 1], cur + subCost(a[i], b[j], roadsOnly))
      }
      if (!roadsOnly && j < b.length && b[j] === '1' && j + 1 < b.length && isDigit(b[j + 1])) {
        dp[i][j + 1] = Math.min(dp[i][j + 1], cur + 0.4)
      }
    }
  }
  return dp[a.length][b.length]
}

function looksAdmin(text: string): boolean {
  return /[시도군구]$/.test(text) || /광역시|특별시|특별자치/.test(text)
}

function looksRoad(text: string): boolean {
  return /(?:로|대로|번길|길)$/.test(text) || (/[가-힣]/.test(text) && /\d/.test(text) && /로|길/.test(text))
}

const SYLLABLE_DOT = /([가-힣])[.·・．‧∙ㆍ](?=[가-힣])/g

function stripSyllableDots(text: string): string {
  return text.replace(SYLLABLE_DOT, '$1')
}

/** 로+1 read as 뢰/료 immediately before a road number. Not applied to 의료, 자료, 진료. */
function repairAbsorbedRoadDigit(text: string): string {
  if (!/[뢰료]\d/.test(text)) return text
  if (!looksRoad(text) && !/(?:번길|길)$/.test(text)) return text
  return text.replace(/[뢰료](?=\d+(?:번길|길))/g, '로1')
}

function repairTonghap(text: string): string {
  if (!text.includes('통힙')) return text
  if (!looksAdmin(text) && !looksAdmin(stripSyllableDots(text))) return text
  const next = text.replaceAll('통힙', '통합')
  return looksAdmin(next) ? next : text
}

function repairMisread(text: string): string {
  const stripped = stripSyllableDots(text)
  const joined = repairTonghap(stripped)
  return repairAbsorbedRoadDigit(joined)
}

function isProperSuffix(text: string, names: Set<string>): boolean {
  for (const name of names) {
    if (name.length > text.length && name.endsWith(text)) return true
  }
  return false
}

function allowedCost(token: string, cost: number): boolean {
  if (!(cost > 0) || cost > 1.45) return false
  if (graphemes(token).length < 3 && cost > 0.75) return false
  return true
}

export function isKnownPlace(text: string): boolean {
  return KNOWN.has(text)
}

const UNIT_TAIL = /^(\d{1,2})이([동호층])$/

/** 01 read as the syllable 이. 401동 must not become 4이동. */
export function repairUnitSyllable(text: string): string {
  const compact = text.replace(/\s+/g, '')
  const match = compact.match(UNIT_TAIL)
  if (!match) return text
  return `${match[1]}01${match[2]}`
}

function hangulWord(text: string): boolean {
  return /^[가-힣]+$/.test(text)
}

function tidyWordText(text: string): string {
  const unit = repairUnitSyllable(text)
  if (unit !== text) return unit
  if (!/\d/.test(text) && /^[가-힣\s]+$/.test(text)) return text.replace(/\s+/g, '')
  return text
}

function digitHangulBoundary(slice: OcrWord[]): boolean {
  return slice.some((word, index) => {
    if (index === 0) return false
    const prev = slice[index - 1].text
    const cur = word.text
    return (/^\d+$/.test(prev) && hangulWord(cur)) || (hangulWord(prev) && /^\d+$/.test(cur))
  })
}

export function correctPlaceToken(text: string): string {
  const repaired = repairUnitSyllable(text)
  if (repaired !== text) return repaired
  const compactName = text.trim()
  if (!/\d/.test(compactName) && /^[가-힣\s]+$/.test(compactName) && /\s/.test(compactName)) {
    const collapsed = compactName.replace(/\s+/g, '')
    if (Array.from(collapsed).length <= 4) return collapsed
  }
  const token = text.trim()
  if (!token || token !== text.trim() || graphemes(token).length < 2 || graphemes(token).length > 16) return text
  if (!/[가-힣]/.test(token)) return text
  const shaped = repairMisread(token)
  if (KNOWN.has(shaped)) return shaped
  if (!looksAdmin(shaped) && !looksRoad(shaped) && !looksAdmin(token) && !looksRoad(token)) return text
  const pools: Set<string>[] = []
  if (looksAdmin(shaped) || looksAdmin(token)) pools.push(ADMIN)
  if (looksRoad(shaped) || looksRoad(token)) pools.push(ROADS)
  if (pools.length === 0) return shaped === token ? text : shaped
  const probe = shaped
  let best: string | null = null
  let bestCost = Infinity
  let second = Infinity
  for (const pool of pools) {
    if (isProperSuffix(probe, pool)) continue
    const roadsOnly = pool === ROADS
    for (const name of pool) {
      const cost = matchCost(probe, name, roadsOnly)
      if (cost < bestCost) {
        second = bestCost
        bestCost = cost
        best = name
      } else if (cost < second) {
        second = cost
      }
    }
  }
  if (!best || !allowedCost(probe, bestCost) || second - bestCost < 0.25) {
    return shaped === token ? text : shaped
  }
  return best
}

function onSameLine(a: OcrWord, b: OcrWord): boolean {
  if (Number.isFinite(a.line) && Number.isFinite(b.line)) return a.line === b.line
  const limit = Math.max(6, Math.min(a.height, b.height) * 0.45)
  return Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) <= limit
}

function inReadingOrder(words: OcrWord[]): OcrWord[] {
  return words
    .slice()
    .sort((a, b) => {
      if (onSameLine(a, b)) return a.x - b.x
      return a.y - b.y || a.x - b.x
    })
    .map((word) => ({ ...word }))
}

function gapOk(prev: OcrWord, next: OcrWord): boolean {
  const gap = next.x - (prev.x + prev.width)
  return gap <= Math.max(8, Math.min(prev.height, next.height) * 0.85)
}

function unionWord(words: OcrWord[], text: string): OcrWord {
  const x = Math.min(...words.map((word) => word.x))
  const y = Math.min(...words.map((word) => word.y))
  const right = Math.max(...words.map((word) => word.x + word.width))
  const bottom = Math.max(...words.map((word) => word.y + word.height))
  return {
    text,
    x,
    y,
    width: right - x,
    height: bottom - y,
    line: words[0].line,
    space: false,
    raw: words.map((word) => word.raw ?? word.text).join('')
  }
}

function withRaw(word: OcrWord, text: string): OcrWord {
  return { ...word, text, raw: word.raw ?? word.text }
}

function keepMeaningfulRaw(word: OcrWord): OcrWord {
  if (word.raw === undefined) return word
  if (word.raw.replace(/\s+/g, '') !== word.text.replace(/\s+/g, '')) return word
  const { raw: _raw, ...rest } = word
  return rest
}

function takeUnitRun(words: OcrWord[], index: number): { word: OcrWord; taken: number } | null {
  const first = words[index]
  const second = words[index + 1]
  const third = words[index + 2]
  const near = (prev: OcrWord, next: OcrWord): boolean => onSameLine(prev, next) && gapOk(prev, next)
  const single = repairUnitSyllable(first.text)
  if (single !== first.text) return { word: withRaw(first, single), taken: 1 }
  if (second && near(first, second)) {
    const pair = `${first.text}${second.text}`
    const fixed = repairUnitSyllable(pair)
    if (fixed !== pair) return { word: unionWord([first, second], fixed), taken: 2 }
  }
  if (
    second &&
    third &&
    near(first, second) &&
    near(second, third) &&
    /^\d{1,2}$/.test(first.text) &&
    second.text === '이' &&
    /^[동호층]$/.test(third.text)
  ) {
    return { word: unionWord([first, second, third], `${first.text}01${third.text}`), taken: 3 }
  }
  return null
}

function markReadingSpaces(words: OcrWord[]): OcrWord[] {
  return words.map((word, index) => {
    if (index === 0) return { ...word, space: false }
    const prev = words[index - 1]
    if (!onSameLine(prev, word)) return { ...word, space: true }
    const gap = word.x - (prev.x + prev.width)
    const em = Math.max(4, Math.min(prev.height, word.height))
    if (hangulWord(prev.text) && hangulWord(word.text)) {
      const name = /^[가-힣]$/.test(prev.text) && /^[가-힣]{2,3}$/.test(word.text)
      return { ...word, space: gap > em * (name ? 0.85 : 0.5) }
    }
    if (/^\d+$/.test(prev.text) && /^[동호층번가]$/.test(word.text)) {
      return { ...word, space: gap > em * 0.55 }
    }
    if ((/^\d+$/.test(prev.text) && hangulWord(word.text)) || (hangulWord(prev.text) && /^\d+$/.test(word.text))) {
      return { ...word, space: true }
    }
    return { ...word, space: gap > em * 0.28 }
  })
}

export function correctPlaceWords(words: OcrWord[]): OcrWord[] {
  if (words.length === 0) return words
  const ordered = inReadingOrder(words).map((word) => {
    const text = tidyWordText(word.text)
    return text === word.text ? word : withRaw(word, text)
  })
  const units: OcrWord[] = []
  let cursor = 0
  while (cursor < ordered.length) {
    const run = takeUnitRun(ordered, cursor)
    if (run) {
      units.push(run.word)
      cursor += run.taken
      continue
    }
    units.push(ordered[cursor])
    cursor += 1
  }
  const out: OcrWord[] = []
  let i = 0
  while (i < units.length) {
    let taken = 1
    let merged: OcrWord | null = null
    const max = Math.min(3, units.length - i)
    for (let n = max; n >= 2; n -= 1) {
      const slice = units.slice(i, i + n)
      const adjacent = slice.every((word, index) => index === 0 || (onSameLine(slice[index - 1], word) && gapOk(slice[index - 1], word)))
      if (!adjacent || digitHangulBoundary(slice)) continue
      if (slice.some((word) => KNOWN.has(word.text))) continue
      const joined = slice.map((word) => word.text).join('')
      const fixed = correctPlaceToken(joined)
      if (fixed !== joined && KNOWN.has(fixed)) {
        merged = unionWord(slice, fixed)
        taken = n
        break
      }
      if (KNOWN.has(joined) && joined.length > slice[0].text.length) {
        merged = unionWord(slice, joined)
        taken = n
        break
      }
    }
    if (merged) {
      out.push(merged)
      i += taken
      continue
    }
    const word = units[i]
    const fixed = correctPlaceToken(word.text)
    out.push(fixed === word.text ? word : withRaw(word, fixed))
    i += 1
  }
  return markReadingSpaces(out).map(keepMeaningfulRaw)
}
