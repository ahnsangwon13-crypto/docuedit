import { createRequire } from 'node:module'
import { decodeImage } from './decode.mjs'
import { rgbaToGray, encodePgm } from './build/entry.mjs'
import { join } from 'node:path'
import os from 'node:os'
const require = createRequire(import.meta.url)
const { createWorker } = require('tesseract.js')
const dir = 'C:/Users/sahn/Projects/DocuEdit/src/renderer/public/tesseract'
const w = await createWorker('kor+eng', 1, { langPath: dir, corePath: dir, gzip: true, cacheMethod: 'none' })
const name = process.argv[2] || 'malgun-clean.png'
const rgba = decodeImage(join(os.tmpdir(), 'docuedit-ocr-test', name))
await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', user_defined_dpi: '300' })
const r = await w.recognize(encodePgm(rgbaToGray(rgba)), {}, { text: true, blocks: true })
for (const b of r.data.blocks) for (const p of b.paragraphs) for (const l of p.lines) {
  if (!/남동|사업자|테헤란/.test(l.text)) continue
  console.log('LINE', JSON.stringify(l.text), 'bbox', l.bbox.x0, l.bbox.y0, l.bbox.x1, l.bbox.y1, 'baseline', JSON.stringify(l.baseline))
  for (const wd of l.words) {
    console.log('  WORD', JSON.stringify(wd.text), 'bbox', wd.bbox.x0, wd.bbox.x1, 'y', wd.bbox.y0, wd.bbox.y1)
    console.log('     ', wd.symbols.map(s => `${s.text}[${s.bbox.x0}-${s.bbox.x1} y${s.bbox.y0}-${s.bbox.y1} c${Math.round(s.confidence)}]`).join(' '))
  }
}
await w.terminate()
