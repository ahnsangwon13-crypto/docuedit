import { build } from 'esbuild'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { join } from 'path'

const outfile = join(tmpdir(), 'docuedit-ocr-select-check.cjs')
await build({
  entryPoints: ['src/renderer/src/lib/ocrSelect.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile,
  logLevel: 'silent'
})

const require = createRequire(import.meta.url)
const { mergeLineRects, selectionFromDrag, wordsForSelection } = require(outfile)

const words = [
  { text: '윗줄', x: 40, y: 4, width: 70, height: 22, line: 0 },
  { text: '경기도', x: 40, y: 48, width: 84, height: 28, line: 1 },
  { text: '용인시', x: 132, y: 48, width: 80, height: 28, line: 1 },
  { text: '옆칸', x: 420, y: 48, width: 64, height: 28, line: 1 },
  { text: '101동', x: 40, y: 108, width: 74, height: 26, line: 2 },
  { text: '703호', x: 122, y: 108, width: 76, height: 26, line: 2 },
  { text: '아래옆', x: 420, y: 108, width: 64, height: 26, line: 2 }
]

const sel = selectionFromDrag(words, 50, 58, 180, 118)
if (!sel) throw new Error('drag did not start on a glyph')
const picked = wordsForSelection(words, sel)
const texts = picked.map((word) => word.text)
for (const banned of ['윗줄', '옆칸', '아래옆']) {
  if (texts.includes(banned)) throw new Error(`neighbor included: ${banned}`)
}
for (const needed of ['경기도', '용인시', '101동', '703호']) {
  if (!texts.includes(needed)) throw new Error(`missing glyph: ${needed}`)
}

const rects = mergeLineRects(picked)
if (rects.length !== 2) throw new Error(`expected 2 highlight rects, got ${rects.length}`)
rects.sort((a, b) => a.y - b.y)
if (rects[0].y + rects[0].height > rects[1].y) throw new Error('highlight y ranges overlap')
for (const rect of rects) {
  const onLine = picked.filter((word) => word.y < rect.y + rect.height && word.y + word.height > rect.y)
  const left = Math.min(...onLine.map((word) => word.x))
  const right = Math.max(...onLine.map((word) => word.x + word.width))
  if (rect.x < left - 0.5 || rect.x + rect.width > right + 0.5) {
    throw new Error('highlight x is outside selected words')
  }
}

console.log(JSON.stringify({ texts, rects }, null, 2))
