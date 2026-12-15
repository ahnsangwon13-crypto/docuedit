// Page reading on top of Windows.Media.Ocr. The engine splits some Hangul lines in two when every syllable
// has a detached final consonant (신청인 성명 홍길동 comes back as "시 처 이 며 호 71 도" over "O O OO 근 O"),
// and small glyphs read poorly. Suspicious lines are read again from the pixels at other glyph heights; a
// re-read is kept only when it is structurally more plausible. Nothing is substituted by guesswork.

export interface OcrBox {
  text: string
  x: number
  y: number
  width: number
  height: number
  line: number
}

export interface OcrPass {
  width: number
  height: number
  /** Share of light gray or tinted watermark/security-pattern pixels on the full page. */
  bgShare?: number
  /** Share of dark neutral text ink pixels on the full page. */
  inkShare?: number
  /** Clean threshold actually applied on this pass (when auto-detected or requested). */
  cleaned?: number
  words: OcrBox[]
}

export interface PassRequest {
  scale: number
  /** Vertical scale when it differs from `scale`. */
  scaleY?: number
  /** White border in output pixels. */
  pad?: number
  /** Darkens anti-aliased pixels: v' = v^gamma on 0..1. */
  gamma?: number
  /** Drops light gray (>= clean) and tinted watermark pixels to white while preserving dark text. */
  clean?: number
  crop?: { x: number; y: number; width: number; height: number }
}

export type RunPass = (req: PassRequest) => Promise<OcrPass | null>

export interface OcrLine {
  id: number
  words: OcrBox[]
  x: number
  y: number
  right: number
  bottom: number
  height: number
  text: string
}

export interface ReadOptions {
  /** Scale of the first pass; word boxes are always in source pixels. */
  baseScale?: number
  /** Stop starting line re-reads after this long. */
  budgetMs?: number
  now?: () => number
  gamma?: number
}

export interface ReadResult {
  words: OcrBox[]
  passes: number
  retried: number
  repaired: number
}

/** Glyph heights (output px) Windows OCR reads best; measured on scripts/win-ocr-test samples. */
const SMALL_GLYPH = 24
const PAGE_GLYPH = 30
const RETRY_GLYPHS = [22, 26, 18]
const RETRY_PAD = 24
const MAX_PAGE_EDGE = 4200
const MAX_RETRIES = 8
/** Darkening anti-aliased edges keeps short strokes (the bar of ㅓ in 처, middle bar of ㅌ, hyphens) visible to the engine. */
const INK_GAMMA = 2
/** Center threshold (0..255) for soft watermark/security-pattern removal at source resolution before downscaling. */
const WATERMARK_CLEAN = 175
const WATERMARK_BG_MIN = 0.05
const WATERMARK_INK_MIN = 0.002

const HANGUL = /[가-힣]/
const HANGUL_ONLY = /^[가-힣]+$/
const DIGITS = /^\d+$/
const LATIN = /[A-Za-z]/
// CJK ideographs, compatibility jamo, fullwidth/CJK punctuation, Latin-1 letters, Greek, Cyrillic, stray marks.
const ODD = /[\u3131-\u318f\u2e80-\u2fff\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef\u00c0-\u024f\u0370-\u03ff\u0400-\u04ff¯`^|»«•]/
// What a detached row of final consonants (ㅇ ㄴ ㅁ ㄹ) reads as.
const FINAL_ROW = /^[O0oQD口□ㅇㅁㄴㄹ근크곤LlI1|\-—–_=()<>»«.,'`~Cc:;]+$/

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function chars(text: string): string[] {
  return Array.from(text)
}

export function groupLines(words: OcrBox[]): OcrLine[] {
  const byLine = new Map<number, OcrBox[]>()
  for (const word of words) {
    const list = byLine.get(word.line)
    if (list) list.push(word)
    else byLine.set(word.line, [word])
  }
  const lines: OcrLine[] = []
  byLine.forEach((list, id) => {
    list.sort((a, b) => a.x - b.x)
    const x = Math.min(...list.map((w) => w.x))
    const y = Math.min(...list.map((w) => w.y))
    const right = Math.max(...list.map((w) => w.x + w.width))
    const bottom = Math.max(...list.map((w) => w.y + w.height))
    lines.push({
      id,
      words: list,
      x,
      y,
      right,
      bottom,
      height: median(list.map((w) => w.height)),
      text: list.map((w) => w.text).join(' ')
    })
  })
  return lines.sort((a, b) => a.y - b.y || a.x - b.x)
}

/** Glyph height of a line. Hangul syllables are about as wide as they are tall, so a squat box means the
 * engine kept only part of the glyph. */
function glyphHeight(words: OcrBox[]): number {
  const heights = words.map((w) => w.height)
  const widths: number[] = []
  for (const word of words) {
    if (!HANGUL_ONLY.test(word.text)) continue
    widths.push(word.width / chars(word.text).length)
  }
  return Math.max(median(heights), widths.length ? median(widths) * 0.95 : 0)
}

function isFinalRow(line: OcrLine): boolean {
  if (line.words.some((w) => HANGUL_ONLY.test(w.text) && chars(w.text).length >= 2 && !FINAL_ROW.test(w.text))) {
    return false
  }
  const all = chars(line.words.map((w) => w.text).join(''))
  if (all.length === 0) return false
  const junk = all.filter((ch) => FINAL_ROW.test(ch)).length
  return junk / all.length >= 0.6
}

function overlapX(a: { x: number; right: number }, b: { x: number; right: number }): number {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x))
}

interface Flags {
  odd: number
  mixed: number
  singles: number
  sandwiched: number
  squat: number
  /** Wide, flat marks among full-height text: the bottom stroke of a syllable read as - or _. */
  flat: number
}

function wordFlags(words: OcrBox[]): Flags {
  let odd = 0
  let mixed = 0
  let singles = 0
  let sandwiched = 0
  let squat = 0
  let flat = 0
  const tall = median(words.filter((w) => HANGUL.test(w.text)).map((w) => w.height))
  words.forEach((word, index) => {
    const text = word.text
    if (tall > 0 && !HANGUL.test(text) && !/[0-9A-Za-z]/.test(text) && word.height < tall * 0.5 && word.width > tall * 0.6) {
      flat += 1
    }
    odd += chars(text).filter((ch) => ODD.test(ch)).length
    if (LATIN.test(text) && HANGUL.test(text)) mixed += 1
    if (HANGUL_ONLY.test(text) && chars(text).length === 1) singles += 1
    if (HANGUL_ONLY.test(text)) {
      const n = chars(text).length
      if (word.width / (n * Math.max(1, word.height)) > 1.3) squat += n
    }
    if (DIGITS.test(text) && index > 0 && index < words.length - 1) {
      const prev = words[index - 1].text
      const next = words[index + 1].text
      if (HANGUL_ONLY.test(prev) && chars(prev).length === 1 && HANGUL_ONLY.test(next) && chars(next).length === 1) {
        sandwiched += 1
      }
    }
  })
  return { odd, mixed, singles, sandwiched, squat, flat }
}

/** Higher is more plausible. Compares readings of the same strip of pixels only. */
export function plausibility(words: OcrBox[]): number {
  if (words.length === 0) return -Infinity
  let score = 0
  for (const word of words) {
    for (const ch of chars(word.text)) {
      if (HANGUL.test(ch)) score += 1
      else if (ch >= '0' && ch <= '9') score += 0.8
      else if (LATIN.test(ch)) score += 0.3
      else if (ODD.test(ch)) score -= 2
      else score += 0.1
    }
  }
  const flags = wordFlags(words)
  score -= flags.mixed * 1.5 + flags.singles * 0.6 + flags.sandwiched * 1.5 + flags.squat * 0.5 + flags.flat
  const rows = new Set(words.map((w) => w.line)).size
  score -= (rows - 1) * 3
  const finals = groupLines(words).filter(isFinalRow).length
  score -= finals * 3
  return score
}

function suspicious(line: OcrLine): boolean {
  const flags = wordFlags(line.words)
  if (flags.odd > 0 || flags.mixed > 0 || flags.sandwiched > 0 || flags.flat > 0) return true
  const hangulWords = line.words.filter((w) => HANGUL_ONLY.test(w.text)).length
  if (hangulWords > 0 && flags.squat >= Math.max(2, hangulWords * 0.5)) return true
  if (line.words.length >= 3 && flags.singles >= line.words.length * 0.6) return true
  return false
}

interface Region {
  lines: OcrLine[]
  x: number
  y: number
  right: number
  bottom: number
  glyph: number
}

function regionOf(lines: OcrLine[]): Region {
  const words = lines.flatMap((l) => l.words)
  const y = Math.min(...lines.map((l) => l.y))
  const bottom = Math.max(...lines.map((l) => l.bottom))
  const glyph = lines.length > 1 ? Math.max(bottom - y, glyphHeight(words)) : glyphHeight(words)
  return {
    lines,
    x: Math.min(...lines.map((l) => l.x)),
    y,
    right: Math.max(...lines.map((l) => l.right)),
    // Squat boxes hold the top of the syllables; the detached finals sit below them.
    bottom: Math.max(bottom, y + glyph),
    glyph
  }
}

function sameRow(a: OcrLine, b: OcrLine): boolean {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y)
  if (overlap < Math.min(a.bottom - a.y, b.bottom - b.y) * 0.5) return false
  const gap = Math.max(a.x, b.x) - Math.min(a.right, b.right)
  return gap <= Math.max(glyphHeight(a.words), glyphHeight(b.words)) * 3
}

function finalRowOf(row: OcrLine, line: OcrLine): boolean {
  if (overlapX(line, row) < Math.min(row.right - row.x, line.right - line.x) * 0.3) return false
  const gap = row.y >= line.y ? row.y - line.bottom : line.y - row.bottom
  return gap <= Math.max(line.height, row.bottom - row.y) * 0.6
}

/** Groups of lines to read again: a suspicious line together with the pieces of the same visual row
 * (Windows OCR also cuts a broken row sideways) and any detached row of finals under or over them. */
export function findRepairs(lines: OcrLine[]): Region[] {
  const parent = lines.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const join = (a: number, b: number): void => {
    parent[find(a)] = find(b)
  }
  const finals = lines.map(isFinalRow)
  const flagged = lines.map((line, i) => !finals[i] && suspicious(line))
  lines.forEach((a, i) => {
    lines.forEach((b, j) => {
      if (j <= i) return
      if (finals[i] !== finals[j]) {
        const [row, line] = finals[i] ? [a, b] : [b, a]
        if (finalRowOf(row, line)) {
          join(i, j)
          flagged[finals[i] ? j : i] = true
        }
      } else if (!finals[i] && sameRow(a, b)) {
        join(i, j)
      }
    })
  })
  const groups = new Map<number, number[]>()
  lines.forEach((_, i) => {
    const root = find(i)
    const list = groups.get(root)
    if (list) list.push(i)
    else groups.set(root, [i])
  })
  const regions: Region[] = []
  groups.forEach((members) => {
    if (!members.some((i) => flagged[i])) return
    if (members.every((i) => finals[i])) return
    regions.push(regionOf(members.map((i) => lines[i])))
  })
  return regions.sort((a, b) => a.y - b.y)
}

function cropFor(region: Region, lines: OcrLine[], size: { width: number; height: number }): PassRequest['crop'] {
  const g = region.glyph
  let top = region.y - g * 0.45
  let bottom = region.bottom + g * 0.45
  for (const other of lines) {
    if (region.lines.includes(other)) continue
    if (overlapX(other, region) <= 0) continue
    if (other.bottom <= region.y + g * 0.2) top = Math.max(top, (other.bottom + region.y) / 2)
    if (other.y >= region.bottom - g * 0.2) bottom = Math.min(bottom, (other.y + region.bottom) / 2)
  }
  const x = Math.max(0, region.x - g * 1.2)
  const right = Math.min(size.width, region.right + g * 1.2)
  top = Math.max(0, top)
  bottom = Math.min(size.height, bottom)
  return { x, y: top, width: Math.max(1, right - x), height: Math.max(1, bottom - top) }
}

function insideRegion(word: OcrBox, region: Region): boolean {
  const mid = word.y + word.height / 2
  const center = word.x + word.width / 2
  const slack = region.glyph * 0.3
  return (
    mid >= region.y - slack &&
    mid <= region.bottom + slack &&
    center >= region.x - region.glyph * 0.5 &&
    center <= region.right + region.glyph * 0.5
  )
}

function pageScore(words: OcrBox[]): number {
  return groupLines(words).reduce((sum, line) => sum + plausibility(line.words), 0)
}

export async function readPage(run: RunPass, options: ReadOptions = {}): Promise<ReadResult | null> {
  const now = options.now ?? (() => Date.now())
  const started = now()
  const base = options.baseScale ?? 1
  const gamma = options.gamma ?? INK_GAMMA
  const first = await run({ scale: base, gamma, clean: -1 })
  if (!first) return null
  let passes = 1
  let page = first
  let pageClean = first.cleaned ?? 0
  let pageGamma = gamma
  const size = { width: first.width, height: first.height }
  const longEdge = Math.max(size.width, size.height)

  // Safety net: if auto-clean dropped faint ink and returned suspiciously few words, compare against uncleaned.
  if (pageClean > 0 && (first.words.length < 30 || pageScore(first.words) < 80)) {
    const raw = await run({ scale: base, gamma, clean: 0 })
    passes += 1
    if (raw && pageScore(raw.words) > pageScore(page.words)) {
      page = raw
      pageClean = 0
      pageGamma = gamma
    }
  }

  // Moderate watermark/tinted background (5-8%) on high-res scans: compare a cleaned pass and keep whichever scores higher.
  if (pageClean === 0 && longEdge >= 1800 && (first.bgShare ?? 0) >= WATERMARK_BG_MIN && (first.inkShare ?? 0) >= WATERMARK_INK_MIN) {
    const cleaned = await run({ scale: base, gamma, clean: WATERMARK_CLEAN })
    passes += 1
    if (cleaned && pageScore(cleaned.words) > pageScore(page.words)) {
      page = cleaned
      pageGamma = gamma
      pageClean = WATERMARK_CLEAN
    }
  }

  const lines1 = groupLines(page.words)
  const glyph = median(lines1.filter((l) => l.words.some((w) => HANGUL.test(w.text))).map((l) => glyphHeight(l.words)))
  if (glyph > 0 && glyph * base < SMALL_GLYPH) {
    const scale = Math.min(base * Math.min(3, PAGE_GLYPH / (glyph * base)), MAX_PAGE_EDGE / longEdge)
    if (scale > base * 1.15) {
      const second = await run({ scale, gamma: pageGamma, clean: pageClean || undefined })
      passes += 1
      if (second && pageScore(second.words) > pageScore(page.words)) page = second
    }
  }

  let words = page.words.map((w) => ({ ...w }))
  const lines = groupLines(words)
  const regions = findRepairs(lines).slice(0, MAX_RETRIES)
  let retried = 0
  let repaired = 0
  const budget = options.budgetMs ?? 1800
  let nextId = Math.max(0, ...words.map((w) => w.line)) + 1
  for (const region of regions) {
    if (now() - started > budget) break
    retried += 1
    const before = region.lines.flatMap((l) => l.words)
    let best = before
    let bestScore = plausibility(before)
    const crop = cropFor(region, lines, size)
    let settled = false
    for (const target of RETRY_GLYPHS) {
      const scale = target / Math.max(1, region.glyph)
      const pass = await run({ scale, pad: RETRY_PAD, gamma: pageGamma, clean: pageClean || undefined, crop })
      passes += 1
      if (!pass) continue
      const got = pass.words.filter((w) => insideRegion(w, region))
      const score = plausibility(got)
      if (score > bestScore) {
        best = got
        bestScore = score
      }
      const rows = groupLines(best)
      if (best !== before && rows.length === 1 && !suspicious(rows[0])) {
        settled = true
        break
      }
      if (now() - started > budget) break
    }
    // Localized watermark or stamp overlapping a single line on an otherwise clean high-res page.
    if (!settled && pageClean === 0 && longEdge >= 1800 && now() - started <= budget) {
      for (const target of [24, 30]) {
        const scale = target / Math.max(1, region.glyph)
        const pass = await run({ scale, pad: RETRY_PAD, gamma, clean: WATERMARK_CLEAN, crop })
        passes += 1
        if (!pass) continue
        const got = pass.words.filter((w) => insideRegion(w, region))
        const score = plausibility(got)
        if (score > bestScore) {
          best = got
          bestScore = score
        }
        const rows = groupLines(best)
        if (best !== before && rows.length === 1 && !suspicious(rows[0])) break
        if (now() - started > budget) break
      }
    }
    if (best === before) continue
    repaired += 1
    const drop = new Set(region.lines.map((l) => l.id))
    const id = nextId
    nextId += 1
    words = words.filter((w) => !drop.has(w.line)).concat(best.map((w) => ({ ...w, line: id })))
  }
  const ordered = groupLines(words).flatMap((line, index) => line.words.map((w) => ({ ...w, line: index })))
  return { words: ordered, passes, retried, repaired }
}
