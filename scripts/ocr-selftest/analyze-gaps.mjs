import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { decodeImage } from './decode.mjs'
import { normalizeLine, stripSpaces, editOps } from './metrics.mjs'
import { rgbaToGray, resizeGray, encodePgm, measureLineInk, gapRuns } from './build/entry.mjs'

const require = createRequire(import.meta.url)
const { createWorker } = require('tesseract.js')
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const T = join(os.tmpdir(), 'docuedit-ocr-test')
const modelDir = join(T, 'models', 'best')
const coreDir = join(root, 'src', 'renderer', 'public', 'tesseract')
const names = process.argv[2] ? process.argv[2].split(',') : ['malgun-clean', 'malgun-scan', 'malgun-small', 'batang-clean', 'batang-small', 'dotum-clean', 'dotum-small']
const SCALE = 1.5

const worker = await createWorker('Hangul', 1, { langPath: modelDir, corePath: coreDir, gzip: false, cacheMethod: 'none' })
await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', user_defined_dpi: '300' })

const all = []
for (const name of names) {
  const gt = JSON.parse(readFileSync(join(T, `${name}.gt.json`), 'utf8').replace(/^\uFEFF/, ''))
  const rgba = decodeImage(join(T, gt.image))
  let gray = rgbaToGray(rgba)
  gray = resizeGray(gray, gray.width * SCALE, gray.height * SCALE, 'lanczos3')
  const r = await worker.recognize(encodePgm(gray), {}, { text: true, blocks: true })
  const lines = []
  for (const b of r.data.blocks) for (const p of b.paragraphs) for (const l of p.lines) lines.push(l)
  const used = new Set()
  const perFont = []
  for (const g of gt.lines) {
    const gtText = normalizeLine(g.text)
    let best = -1
    let bestSim = 0.8
    lines.forEach((l, k) => {
      if (used.has(k)) return
      const a = stripSpaces(gtText)
      const h = stripSpaces(normalizeLine(l.text))
      const sim = 1 - editOps(a, h).dist / Math.max(a.length, h.length, 1)
      if (sim > bestSim) {
        bestSim = sim
        best = k
      }
    })
    if (best < 0) continue
    used.add(best)
    const line = lines[best]
    if (stripSpaces(normalizeLine(line.text)) !== stripSpaces(gtText)) continue
    const ink = measureLineInk(gray, line.bbox, 0, 0)
    if (!ink) continue
    const gaps = gapRuns(ink, 0)
      .map((run) => (run.end - run.start) / ink.textHeight)
      .sort((a, b) => b - a)
    const k = gtText.split(' ').length - 1
    const minWord = k > 0 ? gaps[k - 1] ?? 0 : null
    const maxIntra = gaps[k] ?? 0
    perFont.push({ id: g.id, kind: g.kind, k, minWord, maxIntra, em: ink.textHeight, gaps })
  }
  all.push({ name, perFont })
}

function pctile(arr, p) {
  if (arr.length === 0) return NaN
  const s = arr.slice().sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]
}

for (const { name, perFont } of all) {
  const mw = perFont.filter((x) => x.minWord !== null).map((x) => x.minWord)
  const mi = perFont.map((x) => x.maxIntra)
  const sep = perFont.filter((x) => x.minWord !== null && x.minWord > x.maxIntra).length
  const withSpaces = perFont.filter((x) => x.minWord !== null).length
  console.log(
    name.padEnd(15),
    `lines=${perFont.length}`,
    `separable=${sep}/${withSpaces}`,
    `minWord p0/p10/p50: ${pctile(mw, 0).toFixed(2)}/${pctile(mw, 0.1).toFixed(2)}/${pctile(mw, 0.5).toFixed(2)}`,
    `maxIntra p50/p90/p100: ${pctile(mi, 0.5).toFixed(2)}/${pctile(mi, 0.9).toFixed(2)}/${pctile(mi, 1).toFixed(2)}`
  )
}
const worst = []
for (const { name, perFont } of all) {
  for (const x of perFont) {
    if (x.minWord !== null && x.minWord <= x.maxIntra) worst.push({ name, ...x })
  }
}
console.log('\nnon-separable lines (minWord <= maxIntra):')
for (const w of worst) {
  console.log(' ', w.name, w.id, `k=${w.k}`, `minWord=${w.minWord.toFixed(2)}`, `maxIntra=${w.maxIntra.toFixed(2)}`, `em=${w.em}`, w.gaps.slice(0, w.k + 2).map((g) => g.toFixed(2)).join(','))
}
await worker.terminate()
