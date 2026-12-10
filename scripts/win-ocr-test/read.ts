// Prints what the app pipeline reads from one image, line by line with word boxes.
//   node --experimental-strip-types scripts/win-ocr-test/read.ts <image>
import { groupLines, readPage } from '../../src/main/winOcrPage.ts'
import { startWorker } from './worker.ts'

const file = process.argv[2]
if (!file) throw new Error('usage: read.ts <image>')
const worker = await startWorker()
try {
  const t0 = Date.now()
  const read = await readPage((req) => worker.run(file, req))
  console.log(`${Date.now() - t0}ms passes ${read?.passes} retried ${read?.retried} repaired ${read?.repaired}`)
  for (const line of groupLines(read?.words ?? [])) {
    console.log(`[${line.text}]`)
    for (const w of line.words) console.log(`   '${w.text}' x=${w.x.toFixed(0)} y=${w.y.toFixed(0)} w=${w.width.toFixed(0)} h=${w.height.toFixed(0)}`)
  }
} finally {
  worker.close()
}
