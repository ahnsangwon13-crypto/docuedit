// Compares OCR on the page raster DocuEdit makes from a PDF before and after the 300 DPI change.
//
//   powershell -File scripts/win-ocr-test/make-samples.ps1
//   node --experimental-strip-types scripts/win-ocr-test/raster.ts [variants] [only]
//
// The A4 samples stand in for PDF pages. Variants:
//   old   raster at the previous window-based size (A4 long edge 1684), first pass at 1
//   b2800 300 DPI raster, renderer downscales to 2800 before OCR (previous WIN_MAX_EDGE)
//   full  300 DPI raster sent whole, first pass at 2800/edge, re-reads crop the full raster// Non-A4 samples (images opened as they are) are read as they are by every variant.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { readPage, type OcrBox } from '../../src/main/winOcrPage.ts'
import { correctPlaceWords } from '../../src/renderer/src/lib/placeNames.ts'
import { startWorker } from './worker.ts'

interface Expected {
  text: string
  pt: number
  px: number
  y: number
}

// Same line matching as run.ts (which runs on import, so it is not imported here).
function readLines(words: OcrBox[], expected: Expected[]): string[] {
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
interface Page {
  name: string
  file: string
  lines: Expected[]
}

const dir = process.env.WINOCR_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-winocr')
const outDir = join(dir, 'raster')
mkdirSync(outDir, { recursive: true })
const pages = JSON.parse(readFileSync(join(dir, 'layout.json'), 'utf8').replace(/^\uFEFF/, '')) as Page[]

const OLD_A4_EDGE = 1684
const NEW_A4_EDGE = 3508
const FIRST_EDGE = Number(process.env.WINOCR_FIRST_EDGE ?? 2800)

const squash = (text: string): string => text.replace(/\s+/g, '')

async function resized(page: Page, edge: number, tag: string): Promise<{ file: string; f: number; edge: number }> {
  const image = await loadImage(readFileSync(page.file))
  const srcEdge = Math.max(image.width, image.height)
  const f = edge / srcEdge
  if (Math.abs(f - 1) < 1e-3) return { file: page.file, f: 1, edge: srcEdge }
  const w = Math.round(image.width * f)
  const h = Math.round(image.height * f)
  const canvas = createCanvas(w, h)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, w, h)
  const file = join(outDir, `${page.name}-${tag}.png`)
  writeFileSync(file, canvas.toBuffer('image/png'))
  return { file, f, edge: Math.max(w, h) }
}

const variants = (process.argv[2] && process.argv[2] !== '-' ? process.argv[2] : 'old,b2800,full').split(',')
const only = process.argv[3]
const worker = await startWorker()
const results = new Map<string, { ok: boolean[]; texts: string[]; ms: number }[]>()
try {
  for (const variant of variants) {
    const rows: { ok: boolean[]; texts: string[]; ms: number }[] = []
    let ok = 0
    let total = 0
    for (const page of pages) {
      if (only && !page.name.includes(only)) continue
      const a4 = page.name.startsWith('a4-')
      let src = { file: page.file, f: 1, edge: 0 }
      let baseScale = 1
      if (a4) {
        // A 150 DPI scan is drawn at 300 DPI by the new raster.
        const raster = await resized(page, NEW_A4_EDGE, 'r300')
        if (variant === 'old') src = await resized(page, OLD_A4_EDGE, 'old')
        else if (variant === 'b2800') {
          const r = await resized(page, 2800, 'b2800')
          src = r
        } else {
          src = raster
          baseScale = Math.min(1, FIRST_EDGE / raster.edge)
        }
      } else {
        const image = await loadImage(readFileSync(page.file))
        baseScale = Math.min(1, 2800 / Math.max(image.width, image.height))
      }
      const t0 = Date.now()
      const read = await readPage((req) => worker.run(src.file, req), { baseScale })
      const ms = Date.now() - t0
      const words = (read?.words ?? []).map((w) => ({
        ...w,
        x: w.x / src.f,
        y: w.y / src.f,
        width: w.width / src.f,
        height: w.height / src.f
      }))
      const got = readLines(correctPlaceWords(words) as OcrBox[], page.lines)
      const flags = page.lines.map((line, i) => squash(got[i]) === squash(line.text))
      const n = flags.filter(Boolean).length
      ok += n
      total += page.lines.length
      rows.push({ ok: flags, texts: got, ms })
      console.log(`${variant.padEnd(6)} ${page.name.padEnd(28)} ${n}/${page.lines.length}  ${ms}ms  passes ${read?.passes} retried ${read?.retried} repaired ${read?.repaired}`)
    }
    const times = rows.map((r) => r.ms).sort((a, b) => a - b)
    console.log(`== ${variant}: ${ok}/${total}  median ${times[Math.floor(times.length / 2)]}ms  max ${times[times.length - 1]}ms\n`)
    results.set(variant, rows)
  }
  const base = results.get(variants[0])
  if (base) {
    for (const variant of variants.slice(1)) {
      const rows = results.get(variant)!
      let lost = 0
      let gained = 0
      const changes: string[] = []
      let pi = 0
      for (const page of pages) {
        if (only && !page.name.includes(only)) continue
        page.lines.forEach((line, i) => {
          const a = base[pi].ok[i]
          const b = rows[pi].ok[i]
          if (a && !b) lost += 1
          if (!a && b) gained += 1
          if (a !== b) changes.push(`  ${page.name} ${line.pt || line.px} ${a ? 'OK' : 'XX'}->${b ? 'OK' : 'XX'} [${base[pi].texts[i]}] -> [${rows[pi].texts[i]}]`)
        })
        pi += 1
      }
      console.log(`${variants[0]} -> ${variant}: gained ${gained}, lost ${lost}`)
      if (process.env.WINOCR_VERBOSE) for (const line of changes) console.log(line)
    }
  }
} finally {
  worker.close()
}
