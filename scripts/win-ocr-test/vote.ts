// Experiment: read each page at several glyph heights and compare single scales with a per-line vote.
//   node --experimental-strip-types scripts/win-ocr-test/vote.ts [targets e.g. 22,26,30]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { plausibility, type OcrBox } from '../../src/main/winOcrPage.ts'
import { startWorker } from './worker.ts'

interface Expected { text: string; pt: number; px: number; y: number }
interface Page { name: string; file: string; lines: Expected[] }

const dir = process.env.WINOCR_DIR ?? join(process.env.TEMP ?? '.', 'docuedit-winocr')
const pages = JSON.parse(readFileSync(join(dir, 'layout.json'), 'utf8').replace(/^\uFEFF/, '')) as Page[]
const targets = (process.argv[2] ?? '18,22,26,30,34').split(',').map(Number)
const squash = (t: string): string => t.replace(/\s+/g, '')

function lineWords(words: OcrBox[], line: Expected): OcrBox[] {
  return words.filter((w) => {
    const mid = w.y + w.height / 2
    return mid >= line.y && mid <= line.y + line.px * 1.6
  }).sort((a, b) => a.x - b.x)
}

const worker = await startWorker()
const ok = new Map<string, number>()
let total = 0
const bump = (k: string, v: boolean): void => { ok.set(k, (ok.get(k) ?? 0) + (v ? 1 : 0)) }
try {
  for (const page of pages) {
    const ink = page.lines.map((l) => l.px * 0.85).sort((a, b) => a - b)[Math.floor(page.lines.length / 2)]
    const passes: OcrBox[][] = []
    for (const t of targets) {
      const pass = await worker.run(page.file, { scale: t / ink, gamma: 2 })
      passes.push(pass?.words ?? [])
    }
    for (const line of page.lines) {
      total += 1
      const reads = passes.map((p) => lineWords(p, line))
      reads.forEach((r, i) => bump(`T${targets[i]}`, squash(r.map((w) => w.text).join('')) === squash(line.text)))
      const groups = new Map<string, { n: number; score: number; idx: number }>()
      reads.forEach((r, i) => {
        const key = squash(r.map((w) => w.text).join(''))
        const g = groups.get(key) ?? { n: 0, score: plausibility(r), idx: i }
        g.n += 1
        groups.set(key, g)
      })
      const best = [...groups.entries()].sort((a, b) => b[1].n - a[1].n || b[1].score - a[1].score)[0]
      bump('vote', best[0] === squash(line.text))
      const plaus = [...groups.entries()].sort((a, b) => b[1].score - a[1].score || b[1].n - a[1].n)[0]
      bump('plaus', plaus[0] === squash(line.text))
      bump('oracle', groups.has(squash(line.text)))
    }
    process.stdout.write('.')
  }
} finally {
  worker.close()
}
console.log(`\ntargets ${targets.join(',')}  lines ${total}`)
for (const [k, v] of ok) console.log(`${k.padEnd(8)} ${v}/${total}`)
