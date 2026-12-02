import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { decodeImage } from './decode.mjs'
import { rgbaToGray, encodePgm } from './build/entry.mjs'
import { normalizeLine, stripSpaces } from './metrics.mjs'
import { join } from 'node:path'
import os from 'node:os'
const require = createRequire(import.meta.url)
const { createWorker } = require('tesseract.js')
const dir = 'C:/Users/sahn/Projects/DocuEdit/src/renderer/public/tesseract'
const langs = process.argv[3] || 'kor+eng'
const w = await createWorker(langs, 1, { langPath: dir, corePath: dir, gzip: true, cacheMethod: 'none' })
const name = process.argv[2] || 'malgun-clean'
const T = join(os.tmpdir(), 'docuedit-ocr-test')
const gt = JSON.parse(readFileSync(join(T, name + '.gt.json'), 'utf8').replace(/^\uFEFF/, ''))
const rgba = decodeImage(join(T, gt.image))
await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', user_defined_dpi: '300' })
const r = await w.recognize(encodePgm(rgbaToGray(rgba)), {}, { text: true, blocks: true })
const gts = gt.lines.map(l => normalizeLine(l.text))
for (const b of r.data.blocks) for (const p of b.paragraphs) for (const l of p.lines) {
  const t = normalizeLine(l.text)
  const ok = gts.includes(t)
  const wc = l.words.map(x => Math.round(x.confidence))
  console.log((ok ? 'OK ' : 'XX '), String(Math.round(l.confidence)).padStart(3), 'minW', String(Math.min(...wc)).padStart(3), t)
}
await w.terminate()
