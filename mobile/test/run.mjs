// Drives the built mobile app at phone size with touch input, then checks the PDF it hands to "share".
// node mobile/test/run.mjs <text.pdf> <photo.jpg> [screenshot dir]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { preview } from 'vite'
import { connect, sleep } from '../../scripts/fontmatch-test/cdp.mjs'

const [pdf, photo] = process.argv.slice(2, 4).map((p) => resolve(p))
// Set MOBILE_URL to check a deployed copy instead of the local build.
const site = process.env.MOBILE_URL ?? 'http://localhost:5173/'
const shots = process.argv[4] ?? join(tmpdir(), 'docuedit-mobile')
mkdirSync(shots, { recursive: true })
const server = await preview({ configFile: join(dirname(fileURLToPath(import.meta.url)), '..', 'vite.config.ts') })
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const child = spawn(edge, ['--headless=new', '--remote-debugging-port=9378', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-mobile-'))}`, site], { stdio: 'ignore' })
let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${detail}`}`)
}
try {
  const app = await connect(9378)
  const outside = []
  const errors = []
  app.on((m) => {
    if (m.method === 'Network.requestWillBeSent' && !m.params.request.url.startsWith(site) && !/^(blob|data):/.test(m.params.request.url)) outside.push(m.params.request.url)
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`)
  })
  for (const domain of ['Network', 'Runtime', 'Log', 'DOM', 'Page']) await app.send(`${domain}.enable`)
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await app.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await app.send('Page.reload')
  await sleep(1500)
  const shot = (name) => app.screenshot(join(shots, `${name}.png`))
  const until = async (what, expr, seconds = 30) => {
    for (let i = 0; i < seconds * 5; i += 1) {
      if (await app.evaluate(`Boolean(document.body) && Boolean(${expr})`)) return
      await sleep(200)
    }
    await shot('stuck')
    throw new Error(`timed out: ${what}; ${await app.evaluate('document.body.innerText')}; ${errors.join(' | ')}`)
  }
  const idle = (seconds) => until('idle', `!document.querySelector('.busy-card')`, seconds)
  const touch = async (type, ...points) => app.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const tapAt = async (x, y) => {
    await touch('touchStart', [x, y])
    await touch('touchEnd')
    await sleep(350)
  }
  const tap = async (label) => {
    const at = await app.evaluate(`(() => { const all = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && (b.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)})); const b = all.at(-1); if (!b) return null; b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
    if (!at) throw new Error(`no button: ${label}; ${await app.evaluate('document.body.innerText')}`)
    await tapAt(...at)
  }
  const pick = async (files) => {
    const { result } = await app.send('DOM.getDocument')
    const { result: node } = await app.send('DOM.querySelector', { nodeId: result.root.nodeId, selector: '[data-testid=files]' })
    await app.send('DOM.setFileInputFiles', { files, nodeId: node.nodeId })
  }
  const masks = () => app.evaluate(`document.querySelectorAll('.page-sheet .mask').length`)

  await until('home', `document.body.innerText.includes('서류 열기')`)
  await shot('1-home')
  await pick([pdf, photo])
  await until('opened', `document.querySelector('.count')?.textContent.includes('/ 2')`)
  await idle()
  report(true, 'opens a PDF and a photo as two pages')
  await sleep(500)
  await shot('2-editor')

  // Turning pages: swipe, side tap, buttons, and no accidental turns.
  const count = () => app.evaluate(`document.querySelector('.count').textContent.replace(/\\s/g, '')`)
  const swipe = async (from, to, y = 400, dy = 0) => {
    await touch('touchStart', [from, y])
    for (let i = 1; i <= 6; i += 1) await touch('touchMove', [from + ((to - from) * i) / 6, y + (dy * i) / 6])
  }
  await swipe(320, 140)
  const pulled = await app.evaluate(`(() => { const r = document.querySelector('.page-side').getBoundingClientRect(); return innerWidth - r.left })()`)
  await shot('2-swiping')
  report(pulled > 100, 'the next page follows the finger', Math.round(pulled))
  await touch('touchEnd')
  await sleep(400)
  report((await count()) === '2/2', 'swiping left opens the next page', await count())
  await shot('2-second')
  await swipe(320, 100)
  await touch('touchEnd')
  await sleep(400)
  report((await count()) === '2/2', 'swiping past the last page stays there')
  await swipe(80, 260)
  await touch('touchEnd')
  await sleep(400)
  report((await count()) === '1/2', 'swiping right goes back')
  await swipe(200, 215, 300, 200)
  await touch('touchEnd')
  await sleep(300)
  report((await count()) === '1/2', 'an up-down movement does not turn the page')
  await tapAt(195, 450)
  report((await count()) === '1/2', 'tapping the middle does not turn the page')
  await tapAt(350, 250)
  report((await count()) === '2/2', 'tapping the right side opens the next page')
  await tap('이전 쪽')
  report((await count()) === '1/2', 'the arrow goes back')

  await tap('가리기')
  await tap('다음 쪽')
  report((await count()) === '2/2', 'pages can be turned while masking')
  await tap('이전 쪽')
  await tap('자동으로 찾기')
  await shot('3-auto')
  await tap('모든 페이지에서 찾아 가리기')
  const started = Date.now()
  await sleep(500)
  await idle(120)
  const message = await app.evaluate(`document.querySelector('.toast')?.textContent`)
  report(/^6곳/.test(message ?? ''), 'finds three numbers in the PDF and three in the photo', `${message} (${Math.round((Date.now() - started) / 1000)}s)`)
  report((await masks()) === 3, 'masks on page 1', await masks())
  await shot('4-masked')

  // Draw by finger, tap to select, remove.
  // Rub unsteadily over text; what remains must be a straight box around that text only.
  const line = (share) => app.evaluate(`(() => { const r = document.querySelector('.page-sheet').getBoundingClientRect(); return r.y + r.height * ${share} })()`)
  const [address, phoneLine] = [await line(0.396), await line(0.436)]
  const rub = async (from, to, y) => {
    await touch('touchStart', [from, y])
    for (let pass = 0; pass < 3; pass += 1) {
      for (let i = 1; i <= 8; i += 1) await touch('touchMove', [pass % 2 ? to - ((to - from) * i) / 8 : from + ((to - from) * i) / 8, y + ((i * 5 + pass * 3) % 7) - 3])
    }
  }
  const boxes = () => app.evaluate(`[...document.querySelectorAll('.page-sheet .mask')].map((m) => { const r = m.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) })`)
  await rub(84, 164, phoneLine)
  await sleep(150)
  await shot('5-rubbing')
  report(await app.evaluate(`Boolean(document.querySelector('.rubbing polyline')) && document.querySelectorAll('.page-sheet .mask').length === 3`), 'rubbing only highlights until the finger lifts')
  await touch('touchEnd')
  await until('snapped', `!document.querySelector('.rubbing')`)
  const [auto, , , phone] = await boxes()
  report((await masks()) === 4 && Math.abs(phone[3] - auto[3]) <= 4, 'rubbing a phone number leaves one line-high box', JSON.stringify({ auto, phone }))
  await shot('5-snapped')
  await rub(100, 200, 520)
  await touch('touchEnd')
  await until('blank area', `document.querySelectorAll('.page-sheet .mask').length === 5`)
  report(true, 'rubbing where there is no text still covers it')
  // Straight after lifting the finger: this tap must not be lost.
  await tap('되돌리기')
  report((await masks()) === 4, 'undo right after rubbing takes back the last mask', await masks())
  await tapAt(phone[0] + phone[2] / 2, phone[1] + phone[3] / 2)
  await shot('5-selected')
  await tap('가림 해제')
  report((await masks()) === 3, 'tapping a mask can remove it')
  await rub(84, 164, phoneLine)
  await touch('touchEnd')
  await until('snapped again', `document.querySelectorAll('.page-sheet .mask').length === 4`)

  // The colour applies to what is masked next, not to earlier masks.
  await tap('흰색')
  await rub(84, 164, address)
  await touch('touchEnd')
  await until('white mask', `document.querySelectorAll('.page-sheet .mask.white').length === 1`)
  report((await masks()) === 5, 'white masks sit next to black ones')
  await sleep(300)
  await shot('5-white')

  // Two fingers zoom without drawing.
  await touch('touchStart', [170, 400], [220, 400])
  for (let i = 1; i <= 8; i += 1) await touch('touchMove', [170 - i * 8, 400], [220 + i * 8, 400])
  await touch('touchEnd')
  await sleep(300)
  const zoom = await app.evaluate(`new DOMMatrix(getComputedStyle(document.querySelector('.page-sheet')).transform).a`)
  report(zoom > 2 && (await masks()) === 5, 'pinch zooms and does not draw', zoom.toFixed(1))
  await tap('완료')

  await tap('페이지')
  await sleep(500)
  await shot('6-pages')
  await tap('2쪽 보기')
  report((await masks()) === 3, 'photo page keeps its masks', await masks())
  await sleep(300)
  await tap('가리기')
  const name = await app.evaluate(`(() => { const r = document.querySelector('.page-sheet').getBoundingClientRect(); return [r.x + r.width * 0.09, r.x + r.width * 0.5, r.y + r.height * 0.4] })()`)
  await rub(...name)
  await touch('touchEnd')
  await until('snapped on photo', `document.querySelectorAll('.page-sheet .mask').length > 3 && !document.querySelector('.rubbing')`)
  await shot('7-photo')
  await tap('되돌리기')
  await tap('완료')
  await tap('회전')
  await idle()
  const ratio = await app.evaluate(`(() => { const r = document.querySelector('.page-sheet').getBoundingClientRect(); return r.width / r.height })()`)
  report(ratio > 1 && (await masks()) === 3, 'rotates with masks')
  await tap('되돌리기')

  await app.evaluate(`navigator.canShare = () => true; navigator.share = async ({ files }) => { const b = new Uint8Array(await files[0].arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); window.shared = btoa(s) }`)
  await tap('저장')
  await tap('2MB 이하')
  await shot('8-save')
  await tap('2쪽을 PDF로 만들기')
  await until('made', `document.body.innerText.includes('PDF를 만들었습니다')`, 90)
  await sleep(300)
  await shot('9-share')
  await tap('보내기')
  await until('shared', 'window.shared')
  const bytes = Buffer.from(await app.evaluate('window.shared'), 'base64')
  writeFileSync(join(shots, 'result.pdf'), bytes)
  const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  let text = ''
  for (let i = 1; i <= doc.numPages; i += 1) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join('')
  report(doc.numPages === 2, 'shared PDF has both pages')
  report(bytes.length <= 2 * 1024 * 1024, 'shared PDF fits 2MB', `${Math.round(bytes.length / 1024)}KB`)
  report(!/1234567|2345678|3456789/.test(text.replace(/\s/g, '')), 'shared PDF holds no masked number')
  report(outside.length === 0, 'nothing is requested from another site', outside.join(', '))
  report(errors.length === 0, 'no errors in the page', errors.join(' | '))
} finally {
  child.kill()
  await server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
