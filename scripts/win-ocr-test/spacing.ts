// Word spacing of OCR text as DocuEdit copies it, against the expected lines of make-samples.ps1.
//
//   powershell -File scripts/win-ocr-test/make-samples.ps1
//   node --experimental-strip-types scripts/win-ocr-test/spacing.ts collect   # Windows OCR -> spacing-words.json
//   node --experimental-strip-types scripts/win-ocr-test/spacing.ts           # score spacing from the saved words
//
// A line counts only when its characters are already right (spaces ignored), so the score isolates spacing.
// Every boundary between two OCR words is labelled with whether the expected text has a space there.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPage, type OcrBox } from '../../src/main/winOcrPage.ts'
import { correctPlaceWords } from '../../src/renderer/src/lib/placeNames.ts'
import { joinWords } from '../../src/renderer/src/lib/ocrSelect.ts'
import type { OcrWord } from '../../src/renderer/src/types.ts'

interface Expected {
  text: string
  pt: number
  px: number
  y: number
}
interface Page {
  name: string
  file: string
  lines: Expected[]
}

const dir = process.env.WINOCR_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-winocr')
const pages = JSON.parse(readFileSync(join(dir, 'layout.json'), 'utf8').replace(/^\uFEFF/, '')) as Page[]
const cache = join(dir, 'spacing-words.json')
const squash = (text: string): string => text.replace(/\s+/g, '')

function imageEdge(file: string): number {
  const buf = readFileSync(file)
  if (buf[0] === 0x89) return Math.max(buf.readUInt32BE(16), buf.readUInt32BE(20))
  let i = 2
  while (i < buf.length) {
    const marker = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xc2) return Math.max(buf.readUInt16BE(i + 5), buf.readUInt16BE(i + 7))
    i += 2 + len
  }
  return 0
}

if (process.argv[2] === 'collect') {
  const { startWorker } = await import('./worker.ts')
  const worker = await startWorker()
  const out: Record<string, OcrBox[]> = {}
  try {
    for (const page of pages) {
      const baseScale = Math.min(1, 2800 / imageEdge(page.file))
      const read = await readPage((req) => worker.run(page.file, req), { baseScale })
      out[page.name] = read?.words ?? []
      console.log(`${page.name}: ${out[page.name].length} words`)
    }
  } finally {
    worker.close()
  }
  writeFileSync(cache, JSON.stringify(out))
  process.exit(0)
}

const saved = JSON.parse(readFileSync(cache, 'utf8')) as Record<string, OcrBox[]>

interface Boundary {
  page: string
  pt: number
  gapEm: number
  space: boolean
  kind: string
  prev: string
  cur: string
}

function kindOf(prev: string, cur: string): string {
  const k = (t: string): string => (/^[가-힣]+$/.test(t) ? 'H' : /^\d+$/.test(t) ? 'D' : /^[A-Za-z]+$/.test(t) ? 'L' : 'X')
  return `${k(prev)}${k(cur)}`
}

let lines = 0
let charsOk = 0
let spacingOk = 0
let engineMerged = 0
const errors: string[] = []
const boundaries: Boundary[] = []
for (const page of pages) {
  const raw = saved[page.name] ?? []
  const words = correctPlaceWords(raw.map((w) => ({ text: w.text, x: w.x, y: w.y, width: w.width, height: w.height, line: w.line })) as OcrWord[])
  const byLine = new Map<number, OcrWord[]>()
  for (const word of words) byLine.set(word.line ?? -1, [...(byLine.get(word.line ?? -1) ?? []), word])
  for (const list of byLine.values()) {
    list.sort((a, b) => a.x - b.x)
    const top = Math.min(...list.map((w) => w.y))
    const expected = page.lines.find((line) => squash(line.text) === squash(list.map((w) => w.text).join('')) && Math.abs(line.y - top) < line.px * 2)
    if (!expected) continue
    lines += 1
    charsOk += 1
    const got = joinWords(list)
    if (got === expected.text) spacingOk += 1
    else errors.push(`${page.name.padEnd(26)} ${String(expected.pt || expected.px).padStart(5)}  [${got}]  expected [${expected.text}]`)
    // Character offsets (spaces removed) where the expected text has a space.
    const spaceAt = new Set<number>()
    let offset = 0
    for (const ch of expected.text) {
      if (ch === ' ') spaceAt.add(offset)
      else offset += 1
    }
    let at = 0
    const boundaryAt = new Set<number>()
    list.forEach((word, index) => {
      at += [...word.text].length
      if (index === list.length - 1) return
      boundaryAt.add(at)
      const cur = list[index + 1]
      const gap = cur.x - (word.x + word.width)
      const em = Math.max(4, Math.min(word.height, cur.height))
      boundaries.push({ page: page.name, pt: expected.pt || expected.px, gapEm: gap / em, space: spaceAt.has(at), kind: kindOf(word.text, cur.text), prev: word.text, cur: cur.text })
    })
    for (const position of spaceAt) if (!boundaryAt.has(position)) engineMerged += 1
  }
}

console.log(`lines with right characters: ${charsOk} (of ${pages.reduce((n, p) => n + p.lines.length, 0)} expected)`)
console.log(`spacing exactly right: ${spacingOk}/${lines}`)
console.log(`expected spaces with no OCR word boundary (engine joined two words): ${engineMerged}`)
const byKind = new Map<string, Boundary[]>()
for (const b of boundaries) byKind.set(b.kind, [...(byKind.get(b.kind) ?? []), b])
for (const [kind, list] of [...byKind].sort()) {
  const spaces = list.filter((b) => b.space).map((b) => b.gapEm).sort((a, b) => a - b)
  const joins = list.filter((b) => !b.space).map((b) => b.gapEm).sort((a, b) => a - b)
  const q = (v: number[], p: number): string => (v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))].toFixed(2) : '-')
  console.log(
    `${kind}: space n=${spaces.length} gap/em min ${q(spaces, 0)} p10 ${q(spaces, 0.1)} med ${q(spaces, 0.5)} | no-space n=${joins.length} med ${q(joins, 0.5)} p90 ${q(joins, 0.9)} max ${q(joins, 0.999)}`
  )
}
if (process.env.SPACING_VERBOSE) for (const line of errors) console.log(line)
if (process.env.SPACING_DUMP) writeFileSync(process.env.SPACING_DUMP, JSON.stringify(boundaries, null, 1))

