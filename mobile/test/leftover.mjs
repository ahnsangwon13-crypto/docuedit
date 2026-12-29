// Prints numbers whose secret half is red, masks them automatically, and counts red pixels left in the saved PDF.
// node mobile/test/leftover.mjs   (needs a build and Edge; writes leftover.pdf to %TEMP%/docuedit-leftover)
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import jpeg from 'jpeg-js'
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { preview } from 'vite'
import { connect, sleep } from '../../scripts/fontmatch-test/cdp.mjs'

const dir = join(tmpdir(), 'docuedit-leftover')
mkdirSync(dir, { recursive: true })
const fonts = ['Malgun Gothic', 'Batang', 'Gulim', 'Arial']
const before = ['', '주민등록번호: ', '성명 홍길동 주민번호 ', '(대표자) ', 'ID No. ', '본인은 iiiiii, WWWW ']
const after = ['', ' (본인)', '입니다.', ', 서울특별시']
const lines = []
for (const font of fonts) for (const [i, b] of before.entries()) for (const size of [10, 14]) lines.push(`<p style="font:${size}px '${font}'">${b}850315-<b>1234567</b>${after[(i + size) % after.length]}</p>`, `<p style="font:${size}px '${font}'">${b.replace('주민', '연락 ')}<b>010-1234-5678</b>${after[(i + size) % after.length]}</p>`)
writeFileSync(join(dir, 'red.html'), `<!doctype html><meta charset="utf-8"><style>@page{size:A4;margin:6mm}p{margin:0 0 2px}b{color:#f00;font-weight:inherit}</style>${lines.join('')}`)
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
spawnSync(edge, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--user-data-dir=${join(dir, 'edge')}`, `--print-to-pdf=${join(dir, 'red.pdf')}`, pathToFileURL(join(dir, 'red.html')).href], { timeout: 60_000 })

/** Counts red pixels in the page picture of a masked PDF; an unmasked one keeps its text, so its colour operator is counted instead. */
async function redPixels(bytes, text = false) {
  const doc = await PDFDocument.load(bytes)
  let total = 0
  const rows = []
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue
    if (obj.dict.lookup(PDFName.of('Filter')) !== PDFName.of('DCTDecode')) {
      // Red text drawn as text: each run counts as if its digits were visible.
      if (text) total += (Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1').match(/1 0 0 rg/g) ?? []).length * 1000
      continue
    }
    const { width, height, data } = jpeg.decode(obj.contents, { useTArray: true, maxMemoryUsageInMB: 1024 })
    for (let y = 0; y < height; y += 1) {
      let n = 0
      for (let x = 0; x < width; x += 1) {
        const k = (y * width + x) * 4
        // Colour fringes around black text are paler than this.
        if (data[k] > 170 && data[k + 1] < 90 && data[k + 2] < 90) n += 1
      }
      if (!n) continue
      total += n
      const last = rows.at(-1)
      if (last && y - last.end <= 6) Object.assign(last, { end: y, n: last.n + n })
      else rows.push({ from: y, end: y, n })
    }
  }
  return { total, rows }
}

const port = Number(process.env.PORT ?? 5173)
const debugPort = Number(process.env.DEBUG_PORT ?? 9379)
const server = await preview({ configFile: join(dirname(fileURLToPath(import.meta.url)), '..', 'vite.config.ts'), preview: { port } })
const child = spawn(edge, ['--headless=new', `--remote-debugging-port=${debugPort}`, '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-left-'))}`, `http://localhost:${port}/index.html`], { stdio: 'ignore' })
try {
  const app = await connect(debugPort)
  await app.send('DOM.enable')
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  const until = async (expr) => {
    for (let i = 0; i < 300; i += 1) {
      if (await app.evaluate(`Boolean(document.body) && Boolean(${expr})`)) return
      await sleep(100)
    }
    throw new Error(`timed out: ${expr}`)
  }
  const press = (label) => app.evaluate(`[...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === ${JSON.stringify(label)}).at(-1).click()`)
  await until(`document.querySelector('[data-testid=files]')`)
  const { result } = await app.send('DOM.getDocument')
  const { result: node } = await app.send('DOM.querySelector', { nodeId: result.root.nodeId, selector: '[data-testid=files]' })
  await app.send('DOM.setFileInputFiles', { files: [join(dir, 'red.pdf')], nodeId: node.nodeId })
  await until(`document.querySelector('.count') && !document.querySelector('.busy-card')`)
  await press('편집')
  await sleep(200)
  await press('가리기')
  await sleep(200)
  await press('자동으로 찾기')
  await sleep(200)
  await press('전화번호')
  await press('모든 페이지에서 찾아 가리기')
  await until(`document.querySelector('.toast')`)
  console.log(await app.evaluate(`document.querySelector('.toast').textContent`), `of ${lines.length}`)
  await app.evaluate(`navigator.canShare = () => true; navigator.share = async ({ files }) => { const b = new Uint8Array(await files[0].arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); window.shared = btoa(s) }`)
  await press('저장')
  await sleep(200)
  await app.evaluate(`[...document.querySelectorAll('button')].find((b) => /PDF로 만들기/.test(b.textContent)).click()`)
  await until(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '보내기')`)
  await press('보내기')
  await until('window.shared')
  const saved = await app.evaluate('window.shared')
  writeFileSync(join(dir, 'leftover.pdf'), Buffer.from(saved, 'base64'))
  const out = await redPixels(Buffer.from(saved, 'base64'))
  // Without masks the same count must find the digits, or a pass means nothing.
  await app.evaluate(`document.querySelector('dialog .text-button').click()`)
  for (let i = 0; i < 3 && (await app.evaluate(`document.querySelectorAll('.page-sheet .mask').length`)); i += 1) {
    await app.evaluate(`document.querySelector('[aria-label=되돌리기]').click()`)
    await sleep(200)
  }
  await app.evaluate('window.shared = null')
  await press('저장')
  await sleep(200)
  await press('20MB 이하')
  await app.evaluate(`[...document.querySelectorAll('button')].find((b) => /PDF로 만들기/.test(b.textContent)).click()`)
  await until(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '보내기')`)
  await press('보내기')
  await until('window.shared')
  const control = await redPixels(Buffer.from(await app.evaluate('window.shared'), 'base64'), true)
  console.log(`red pixels: ${control.total} unmasked, ${out.total} masked`)
  for (const row of out.rows) console.log(`  y ${row.from}-${row.end}: ${row.n}`)
  const ok = control.total > 10_000 && out.total === 0
  console.log(ok ? 'PASS nothing of the masked digits is left' : 'FAIL')
  process.exitCode = ok ? 0 : 1
} finally {
  child.kill()
  await server.close()
}
process.exit(process.exitCode)
