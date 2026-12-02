import { createRequire } from 'node:module'
import { decodeImage } from './decode.mjs'
import { legacyPrepare, legacyJoinWords, legacySortReadingOrder } from './legacy.mjs'
import { encodePgm } from './build/entry.mjs'
import { join } from 'node:path'
import os from 'node:os'
const require = createRequire(import.meta.url)
const { createWorker } = require('tesseract.js')
const dir = 'C:/Users/sahn/Projects/DocuEdit/src/renderer/public/tesseract'
const w = await createWorker('kor+eng', 1, { langPath: dir, corePath: dir, gzip: true, cacheMethod: 'none' })
const rgba = decodeImage(join(os.tmpdir(), 'docuedit-ocr-test', 'malgun-clean.png'))
const prep = legacyPrepare(rgba)
await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', user_defined_dpi: '300', tessedit_do_invert: '0' })
const r = await w.recognize(encodePgm(prep.image), {}, { text: true, blocks: true })
for (const b of r.data.blocks) for (const p of b.paragraphs) for (const l of p.lines) {
  if (!/남동|사업자/.test(l.text)) continue
  console.log('LINE text:', JSON.stringify(l.text), 'conf', Math.round(l.confidence), 'bbox', JSON.stringify(l.bbox))
  for (const wd of l.words) console.log('   WORD', JSON.stringify(wd.text), 'c', Math.round(wd.confidence), 'x', wd.bbox.x0, '-', wd.bbox.x1, 'y', wd.bbox.y0, '-', wd.bbox.y1, 'syms', wd.symbols.map(s => s.text).join('|'))
}
await w.terminate()
