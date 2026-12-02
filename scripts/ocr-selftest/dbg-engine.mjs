import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { decodeImage } from './decode.mjs'
import { rgbaToGray, prepareForOcr, DEFAULT_ENGINE, encodePgm, tokenizeLine } from './build/entry.mjs'
import { join } from 'node:path'
import os from 'node:os'
const require = createRequire(import.meta.url)
const { createWorker } = require('tesseract.js')
const T = join(os.tmpdir(), 'docuedit-ocr-test')
const w = await createWorker('Hangul', 1, { langPath: join(T, 'models', 'best'), corePath: 'C:/Users/sahn/Projects/DocuEdit/src/renderer/public/tesseract', gzip: false, cacheMethod: 'none' })
const name = process.argv[2] || 'malgun-clean'
const gt = JSON.parse(readFileSync(join(T, name + '.gt.json'), 'utf8').replace(/^\uFEFF/, ''))
const gray = rgbaToGray(decodeImage(join(T, gt.image)))
const prep = prepareForOcr(gray, DEFAULT_ENGINE)
console.log('prep: scale', prep.scale.toFixed(3), 'lineHeight', prep.lineHeight, 'img', prep.image.width, 'x', prep.image.height)
await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', user_defined_dpi: '300' })
const r = await w.recognize(encodePgm(prep.image), {}, { text: true, blocks: true })
for (const b of r.data.blocks) for (const p of b.paragraphs) for (const l of p.lines) {
  const raw = { text: l.text, confidence: l.confidence, bbox: l.bbox }
  const t = tokenizeLine(prep.image, raw)
  console.log(String(Math.round(l.confidence)).padStart(3), JSON.stringify(l.text.replace(/\s+/g, ' ').trim()), '=>', t ? JSON.stringify(t.text) : 'NULL', `bbox y${l.bbox.y0}-${l.bbox.y1}`)
}
await w.terminate()
