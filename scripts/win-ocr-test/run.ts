// Reads the pages from make-samples.ps1 with Windows OCR and scores every expected line.
//
//   powershell -File scripts/win-ocr-test/make-samples.ps1
//   node --experimental-strip-types scripts/win-ocr-test/run.ts            # app pipeline vs single pass
//   node --experimental-strip-types scripts/win-ocr-test/run.ts sweep      # fixed scales, by text height
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { groupLines, readPage, type OcrBox } from '../../src/main/winOcrPage.ts'
import { correctPlaceWords } from '../../src/renderer/src/lib/placeNames.ts'
import { startWorker } from './worker.ts'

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
// The renderer sends at most this long edge (WIN_MAX_EDGE in ocr.ts).
const RENDER_EDGE = 2800

export function readLines(words: OcrBox[], expected: Expected[]): string[] {
  return expected.map((line) => {
    const top = line.y
    const bottom = line.y + line.px * 1.6
    return words
      .filter((w) => {
        const mid = w.y + w.height / 2
        return mid >= top && mid <= bottom
      })
      .sort((a, b) => a.x - b.x)
      .map((w) => w.text)
      .join(' ')
  })
}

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

const mode = process.argv[2] ?? 'page'
const only = process.argv[3] && process.argv[3] !== '-' ? process.argv[3] : undefined
const worker = await startWorker()
try {
  if (mode === 'sweep') {
    const scales = process.argv[4] ? process.argv[4].split(',').map(Number) : [0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1]
    // text height bucket (ink px of a Korean syllable at that scale) -> [ok, total]
    const buckets = new Map<number, [number, number]>()
    for (const page of pages) {
      if (only && !page.name.includes(only)) continue
      for (const scale of scales) {
        const pass = await worker.run(page.file, { scale, gamma: Number(process.env.WINOCR_GAMMA ?? 0) })
        if (!pass) continue
        const got = readLines(pass.words, page.lines)
        const bad: string[] = []
        page.lines.forEach((line, i) => {
          const h = Math.round((line.px * scale * 0.85) / 4) * 4
          const entry = buckets.get(h) ?? [0, 0]
          const ok = squash(got[i]) === squash(line.text)
          entry[0] += ok ? 1 : 0
          entry[1] += 1
          buckets.set(h, entry)
          if (!ok) bad.push(`${line.pt || line.px}: ${got[i]}`)
        })
        console.log(`${page.name} x${scale}: ${page.lines.length - bad.length}/${page.lines.length}  ${bad.slice(0, 4).join(' | ')}`)
      }
    }
    console.log('\nink height px -> exact lines')
    for (const [h, [ok, total]] of [...buckets].sort((a, b) => a[0] - b[0])) {
      console.log(`${String(h).padStart(4)}  ${ok}/${total}  ${((ok / total) * 100).toFixed(0)}%`)
    }
  }
  if (mode === 'page') {
    let okBefore = 0
    let okAfter = 0
    let total = 0
    const times: number[] = []
    const changes: string[] = []
    for (const page of pages) {
      if (only && !page.name.includes(only)) continue
      const edge = imageEdge(page.file)
      const baseScale = Math.min(1, RENDER_EDGE / edge)
      const single = await worker.run(page.file, { scale: baseScale })
      const t0 = Date.now()
      const gamma = process.env.WINOCR_GAMMA ? Number(process.env.WINOCR_GAMMA) : undefined
      const read = await readPage((req) => worker.run(page.file, req), { baseScale, gamma })
      const ms = Date.now() - t0
      times.push(ms)
      const before = readLines(correctPlaceWords(single?.words ?? []) as OcrBox[], page.lines)
      const after = readLines(correctPlaceWords(read?.words ?? []) as OcrBox[], page.lines)
      let pb = 0
      let pa = 0
      page.lines.forEach((line, i) => {
        const b = squash(before[i]) === squash(line.text)
        const a = squash(after[i]) === squash(line.text)
        pb += b ? 1 : 0
        pa += a ? 1 : 0
        if (b !== a || (!a && before[i] !== after[i])) {
          changes.push(`${page.name} ${line.pt || line.px}  ${b ? 'OK' : 'XX'}->${a ? 'OK' : 'XX'}  [${before[i]}] -> [${after[i]}]`)
        }
      })
      okBefore += pb
      okAfter += pa
      total += page.lines.length
      console.log(
        `${page.name.padEnd(28)} before ${pb}/${page.lines.length}  after ${pa}/${page.lines.length}  ${ms}ms  passes ${read?.passes} retried ${read?.retried} repaired ${read?.repaired}`
      )
      if (only || process.env.WINOCR_VERBOSE) {
        page.lines.forEach((line, i) => console.log(`   ${line.text}  |  ${before[i]}  ->  ${after[i]}`))
      }
    }
    console.log('\nchanged lines:')
    for (const line of changes) console.log(`  ${line}`)
    const lost = changes.filter((line) => line.includes('OK->XX')).length
    console.log(`\nexact lines: before ${okBefore}/${total}, after ${okAfter}/${total}, regressed ${lost}; max page ${Math.max(...times)}ms, median ${times.sort((a, b) => a - b)[Math.floor(times.length / 2)]}ms`)
  }
  if (mode === 'crop') {
    // Each expected line alone, at several glyph heights and vertical squashes.
    const variants: Array<{ ink: number; k: number }> = []
    for (const ink of [18, 22, 26, 30, 36]) for (const k of [1, 0.75]) variants.push({ ink, k })
    const score = new Map<string, [number, number, number, number]>()
    for (const page of pages) {
      if (only && !page.name.includes(only)) continue
      for (const line of page.lines) {
        const crop = { x: 0, y: line.y - line.px * 0.15, width: 100000, height: line.px * 1.9 }
        const target = line.text.startsWith('신청인') ? 'split' : 'other'
        const row: string[] = []
        for (const v of variants) {
          const s = v.ink / (line.px * 0.85)
          const pass = await worker.run(page.file, { scale: s, scaleY: s * v.k, pad: 24, crop })
          const text = pass ? groupLines(pass.words).map((l) => l.text).join(' / ') : ''
          const ok = squash(text) === squash(line.text)
          const key = `ink${v.ink} k${v.k}`
          const entry = score.get(key) ?? [0, 0, 0, 0]
          if (target === 'split') {
            entry[0] += ok ? 1 : 0
            entry[1] += 1
          } else {
            entry[2] += ok ? 1 : 0
            entry[3] += 1
          }
          score.set(key, entry)
          if (target === 'split') row.push(`${key}=${ok ? 'OK' : text}`)
        }
        if (row.length) console.log(`${page.name} ${line.pt || line.px}: ${row.join(' | ')}`)
      }
    }
    console.log('\nvariant -> 신청인 lines / other lines')
    for (const [key, [a, b, c, d]] of score) console.log(`${key.padEnd(12)} ${a}/${b}  ${c}/${d}`)
  }
} finally {
  worker.close()
}
