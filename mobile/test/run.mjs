// Drives the built mobile app at phone size with touch input, then checks the PDF it hands to "share".
// node mobile/test/run.mjs <text.pdf> <photo.jpg> [screenshot dir]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import jpeg from 'jpeg-js'
import { preview } from 'vite'
import { connect, sleep } from '../../scripts/fontmatch-test/cdp.mjs'

const port = Number(process.env.PORT ?? 5173)
const debugPort = Number(process.env.DEBUG_PORT ?? 9378)
const [pdf, photo] = process.argv.slice(2, 4).map((p) => resolve(p))
// Set MOBILE_URL to check a deployed copy instead of the local build.
const site = process.env.MOBILE_URL ?? `http://localhost:${port}/`
const shots = process.argv[4] ?? join(tmpdir(), 'docuedit-mobile')
mkdirSync(shots, { recursive: true })
/** Colours (as #rrggbb) of the fully opaque pixels in the pictures placed on a saved PDF. */
async function inkIn(bytes) {
  const doc = await PDFDocument.load(bytes)
  const found = new Map()
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue
    const mask = obj.dict.lookup(PDFName.of('SMask'))
    if (!(mask instanceof PDFRawStream)) continue
    const rgb = decodePDFRawStream(obj).decode()
    const alpha = decodePDFRawStream(mask).decode()
    for (let i = 0; i < alpha.length; i += 1) {
      if (alpha[i] < 255) continue
      const hex = '#' + Buffer.from(rgb.subarray(i * 3, i * 3 + 3)).toString('hex')
      found.set(hex, (found.get(hex) ?? 0) + 1)
    }
  }
  return found
}

const server = process.env.MOBILE_URL
  ? null
  : await preview({ configFile: join(dirname(fileURLToPath(import.meta.url)), '..', 'vite.config.ts'), preview: { port } })
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const openUrl = site.endsWith('/') ? `${site}index.html` : site
const child = spawn(edge, ['--headless=new', `--remote-debugging-port=${debugPort}`, '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-mobile-'))}`, openUrl], { stdio: 'ignore' })
let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${detail}`}`)
}
try {
  const app = await connect(debugPort)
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

  const pickTool = async (label) => {
    await tap('편집')
    await tap(label)
  }

  console.log('bundle', await app.evaluate(`document.querySelector('script[src*=index-]')?.src.split('/').pop()`))
  await until('home', `document.body.innerText.includes('서류 열기')`)
  report(await app.evaluate(`!document.body.innerText.includes('휴대폰 안에서만 처리합니다')`), 'start screen omits the privacy subtitle')
  await shot('1-home')
  await pick([pdf, photo])
  await until('opened', `document.querySelector('.count')?.textContent.includes('/ 2')`)
  await idle()
  report(true, 'opens a PDF and a photo as two pages')
  const barLabels = await app.evaluate(`[...document.querySelectorAll('.tools button')].map((b) => b.textContent.trim())`)
  report(barLabels.join(',') === '추가,편집,회전,페이지', 'bottom bar has four simple buttons', barLabels.join(' · '))
  await sleep(500)
  await shot('2-editor')

  // Edit tray: opens with four tools, toggles off on 편집 again, closes on outside tap without turning the page.
  await tap('편집')
  await sleep(250)
  const trayInfo = await app.evaluate(`[...document.querySelectorAll('.tray button')].map((b) => { const r = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(r.width), Math.round(r.height)] })`)
  report(trayInfo.map(([n]) => n).join(',') === '가리기,텍스트,서명,보정' && trayInfo.every(([, w, h]) => w >= 48 && h >= 48), 'edit menu shows four finger-sized tools', trayInfo.map(([n, w, h]) => `${n}(${w}x${h})`).join(' '))
  await shot('2-edit-menu')
  await tap('편집')
  await sleep(200)
  report(await app.evaluate(`!document.querySelector('.tray')`), 'tapping 편집 again closes the menu')
  await tap('편집')
  await sleep(200)
  await tapAt(350, 250)
  report(await app.evaluate(`!document.querySelector('.tray') && document.querySelector('.count').textContent.replace(/\\s/g, '') === '1/2'`), 'tapping outside closes the menu without turning the page')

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

  await pickTool('가리기')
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
  await pickTool('가리기')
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

  // Text and signatures.
  const items = () => app.evaluate(`[...document.querySelectorAll('.page-sheet .item')].map((m) => { const r = m.getBoundingClientRect(), p = m.parentElement.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, u: (r.x + r.width / 2 - p.x) / p.width, v: (r.y + r.height / 2 - p.y) / p.height, inside: r.x >= p.x - 1 && r.y >= p.y - 1 && r.right <= p.right + 1 && r.bottom <= p.bottom + 1, text: m.textContent, selected: m.classList.contains('selected') } })`)
  const mid = (i) => [i.x + i.w / 2, i.y + i.h / 2]
  const drag = async ([x, y], dx, dy) => {
    await touch('touchStart', [x, y])
    for (let i = 1; i <= 8; i += 1) await touch('touchMove', [x + (dx * i) / 8, y + (dy * i) / 8])
    await touch('touchEnd')
    await sleep(350)
  }
  const type = async (text) => {
    await app.send('Input.insertText', { text })
    await sleep(200)
  }
  await tap('이전 쪽')
  const before = await masks()
  await pickTool('텍스트')
  await sleep(300)
  report(await app.evaluate(`document.activeElement?.tagName === 'TEXTAREA' && document.querySelector('.at-top').getBoundingClientRect().bottom < innerHeight * 0.5`), 'typing starts at once, above where a keyboard opens')
  // Hangul the way a phone keyboard sends it: each syllable is rewritten while it is being composed.
  for (const steps of [['ㅎ', '하', '한'], ['ㄱ', '그', '글']]) {
    for (const text of steps) await app.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await app.send('Input.insertText', { text: steps.at(-1) })
  }
  const composed = await app.evaluate(`document.querySelector('textarea').value`)
  report(composed === '한글', 'Hangul syllables are composed, not split', composed)
  await app.evaluate(`document.querySelector('textarea').select()`)
  await type('제출용 Hello 2026')
  await tap('파랑')
  await shot('10-text')
  await tap('페이지에 넣기')
  let [t] = await items()
  report(t?.text === '제출용 Hello 2026' && t.selected && t.inside, 'typed text appears on the page, selected')
  await drag(mid(t), -40, 110)
  const moved = (await items())[0]
  report(Math.abs(moved.x - t.x + 40) < 3 && Math.abs(moved.y - t.y - 110) < 3 && (await count()) === '1/2', 'text follows the finger and the page stays', `${Math.round(moved.x - t.x)}, ${Math.round(moved.y - t.y)}`)
  await tap('크게')
  const big = (await items())[0]
  report(big.h > moved.h * 1.1, 'text can be made larger')
  await shot('11-text-selected')
  await tapAt(...mid(big))
  await sleep(300)
  report(await app.evaluate(`document.querySelector('textarea')?.value === '제출용 Hello 2026'`), 'tapping selected text opens it again')
  await type('\n아주 긴 문장을 넣어도 종이 밖으로 나가지 않고 다음 줄로 이어져야 합니다 그리고 저장한 파일도 같아야 합니다')
  await tap('고치기 완료')
  t = (await items())[0]
  report(t.inside && t.h > big.h * 2.5, 'long text wraps and stays on the paper')
  await tap('되돌리기')
  t = (await items())[0]
  report(t.text === '제출용 Hello 2026', 'undo takes back an edit')
  await tap('되돌리기')
  await tapAt(350, 180)
  await tapAt(195, 760)
  t = (await items())[0]
  report(!t.selected && (await count()) === '1/2', 'tapping beside it only ends the selection')

  await pickTool('서명')
  await sleep(300)
  const pad = await app.evaluate(`(() => { const r = document.querySelector('.pad canvas').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()`)
  const sign = async () => {
    await touch('touchStart', [pad[0] + 60, pad[1] + 120])
    for (let i = 1; i <= 40; i += 1) await touch('touchMove', [pad[0] + 60 + i * 5, pad[1] + 95 + Math.sin(i / 2.2) * 45])
    await touch('touchEnd')
    await touch('touchStart', [pad[0] + 70, pad[1] + 150])
    for (let i = 1; i <= 10; i += 1) await touch('touchMove', [pad[0] + 70 + i * 18, pad[1] + 150 - i])
    await touch('touchEnd')
    await sleep(200)
  }
  await sign()
  await tapAt(195, 60)
  report(await app.evaluate(`Boolean(document.querySelector('.pad'))`), 'a stray tap does not throw the drawing away')
  await app.evaluate(`document.querySelector('.check input').click()`)
  await shot('12-sign')
  await tap('페이지에 넣기')
  let [, g] = await items()
  report(g?.selected && g.inside, 'the signature is on the page')
  report(await app.evaluate(`(async () => { const i = document.querySelector('.page-sheet .item img'); const b = await createImageBitmap(await (await fetch(i.src)).blob()); const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); const d = c.getImageData(0, 0, b.width, b.height).data; let clear = 0; for (let k = 3; k < d.length; k += 4) if (!d[k]) clear += 1; return clear > d.length / 8 && clear < d.length / 4 })()`), 'its background is transparent')
  await drag(mid(g), 60, 150)
  g = (await items())[1]
  await drag([g.x + g.w + 4, g.y + g.h + 4], 40, 20)
  const wide = (await items())[1]
  report(wide.w > g.w * 1.15 && Math.abs(wide.w / wide.h - g.w / g.h) < 0.05 && Math.abs(wide.x - g.x) < 2, 'pulling the corner resizes it in proportion', `${Math.round(g.w)} -> ${Math.round(wide.w)}`)
  await shot('13-signed')
  report((await masks()) === before, 'masks are untouched')

  // Zoomed in, new text goes where the user is looking.
  await tap('완료')
  await touch('touchStart', [250, 250], [290, 250])
  for (let i = 1; i <= 8; i += 1) await touch('touchMove', [250 - i * 6, 250], [290 + i * 6, 250])
  await touch('touchEnd')
  await pickTool('텍스트')
  await type('확대')
  await tap('페이지에 넣기')
  let z = (await items())[2]
  report(z.x > 0 && z.x + z.w < 390 && z.y > 60 && z.y + z.h < 780, 'text added while zoomed is in view')
  await drag(mid(z), 30, 40)
  const z2 = (await items())[2]
  report(Math.abs(z2.x - z.x - 30) < 3 && Math.abs(z2.y - z.y - 40) < 3, 'it follows the finger while zoomed too')
  await tap('삭제')
  report((await items()).length === 2, 'delete removes it')
  await touch('touchStart', [100, 400], [300, 400])
  for (let i = 1; i <= 8; i += 1) await touch('touchMove', [100 + i * 11, 400], [300 - i * 11, 400])
  await touch('touchEnd')
  await sleep(300)

  await tap('회전')
  await idle()
  const turned = await items()
  await shot('14-turned')
  report(turned.every((i) => i.inside) && turned[0].w > turned[0].h && turned[1].w > turned[1].h, 'after turning the page they stay upright and on the paper')
  await tap('되돌리기')
  report((await items()).length === 2 && (await masks()) === before, 'undo turns the page back with everything on it')

  await pickTool('서명')
  await sleep(300)
  await tap('보관한 서명 넣기')
  report((await items()).length === 3, 'the kept signature can be used again')
  await shot('15-kept')
  await tap('삭제')
  await pickTool('서명')
  await sleep(200)
  await tap('보관한 서명 지우기')
  report(await app.evaluate(`localStorage.getItem('docuedit.mobile.signature') === null && !document.querySelector('.kept')`), 'the kept signature can be removed from the phone')
  await tap('닫기')
  await tap('페이지')
  await sleep(400)
  await shot('16-pages')
  await tap('닫기')
  for (const width of [390, 320]) {
    await app.send('Emulation.setDeviceMetricsOverride', { width, height: width === 320 ? 568 : 844, deviceScaleFactor: 2, mobile: true })
    await sleep(400)
    const cut = await app.evaluate(`[...document.querySelectorAll('.tools button')].filter((b) => b.scrollWidth > b.clientWidth + 1).length + (document.documentElement.scrollWidth > innerWidth ? 1 : 0)`)
    if (width === 320) await shot('17-narrow')
    report(cut === 0, `the toolbar fits a ${width}px wide phone`)
  }
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await sleep(300)
  await pickTool('가리기')
  await tapAt(...mid((await items())[0]))
  report(!(await items()).some((i) => i.selected), 'masking leaves text and signatures alone')
  await tap('완료')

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
  report(await app.evaluate(`document.querySelector('.result').textContent.includes('가린 곳 8곳')`), 'only masks are counted as masked places', await app.evaluate(`document.querySelector('.result').textContent`))

  // An unmasked PDF keeps its own text; long text must break exactly as on screen.
  await tap('닫기')
  await tap('처음으로')
  await tap('작업 지우고 나가기')
  await pick([pdf])
  await until('opened again', `document.querySelector('.count')?.textContent.includes('/ 1')`)
  await idle()
  await pickTool('텍스트')
  await type('확인했습니다.\n아주 긴 문장을 넣어도 종이 밖으로 나가지 않고 다음 줄로 이어져야 합니다 그리고 저장한 파일도 화면과 같아야 합니다 abc 123')
  await tap('페이지에 넣기')
  await tap('완료')
  await pickTool('서명')
  await sleep(300)
  await sign()
  await tap('페이지에 넣기')
  await drag(mid((await items())[1]), 60, 120)
  await tap('완료')
  await sleep(300)
  await shot('18-plain')

  // Colours: before placing, afterwards, any colour at all, and undo in one step.
  const fill = () => app.evaluate(`document.querySelector('.page-sheet .item text').getAttribute('fill')`)
  const inkOnPage = () => app.evaluate(`(async () => { const i = document.querySelector('.page-sheet .item img'); const b = await createImageBitmap(await (await fetch(i.src)).blob()); const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); const d = c.getImageData(0, 0, b.width, b.height).data; const n = {}; let soft = 0, clear = 0; for (let k = 0; k < d.length; k += 4) { if (d[k + 3] === 255) { const h = '#' + [d[k], d[k + 1], d[k + 2]].map((v) => v.toString(16).padStart(2, '0')).join(''); n[h] = (n[h] || 0) + 1 } else if (d[k + 3]) soft += 1; else clear += 1 } return { colors: Object.keys(n), soft, clear } })()`)
  const [note, name2] = await items()
  await tapAt(...mid(note))
  await tap('색')
  await sleep(300)
  await shot('19-palette')
  const swatches = await app.evaluate(`[...document.querySelectorAll('.palette button')].map((b) => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label'), r.width, r.height] })`)
  report(swatches.length === 12 && swatches.every(([n, w, h]) => n && w >= 44 && h >= 44), 'eleven named colours and a free choice, all finger-sized', swatches.map(([n]) => n).join(' '))
  await tap('초록')
  report((await fill()) === '#15803d', 'placed text changes colour')
  await tap('색')
  await tap('다른 색 직접 고르기')
  const slide = async (label, from, to) => {
    const [x, y, w] = await app.evaluate(`(() => { const r = document.querySelector('input[aria-label=${label}]').getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width] })()`)
    await touch('touchStart', [x + 14 + (w - 28) * from, y])
    for (let i = 1; i <= 12; i += 1) await touch('touchMove', [x + 14 + (w - 28) * (from + ((to - from) * i) / 12), y])
    await touch('touchEnd')
    await sleep(200)
  }
  const code = () => app.evaluate(`document.querySelector('[aria-label="색 코드"]').value`)
  const first = await code()
  await slide('색상', 142 / 359, 0.83)
  await slide('밝기', 0.29, 0.45)
  const mixed = await code()
  report(/^#[0-9a-f]{6}$/.test(mixed) && mixed !== first, 'sliders mix a colour by finger', `${first} -> ${mixed}`)
  await shot('20-custom')
  report((await fill()) === '#15803d', 'the page waits until the colour is confirmed')
  await tap('이 색으로 바꾸기')
  report((await fill()) === mixed, 'text takes the mixed colour')
  await tap('되돌리기')
  report((await fill()) === '#15803d', 'one undo takes back the whole colour change', await fill())
  await tap('색')
  await tap('다른 색 직접 고르기')
  await app.evaluate(`(() => { const i = document.querySelector('[aria-label="색 코드"]'); i.focus(); i.select() })()`)
  await type('#0a7f8c')
  await tap('이 색으로 바꾸기')
  report((await fill()) === '#0a7f8c', 'a colour code can be typed')
  await tap('완료')

  const was = await inkOnPage()
  await tapAt(...mid(name2))
  await tap('색')
  await tap('보라')
  await sleep(300)
  const now = await inkOnPage()
  report(now.colors.join() === '#7c3aed' && now.clear === was.clear && Math.abs(now.soft - was.soft) < was.soft * 0.02, 'a placed signature is repainted with its transparency and smooth edges', `${was.colors} -> ${now.colors}, ${now.soft} edge pixels`)
  await tap('되돌리기')
  report((await inkOnPage()).colors.join() === was.colors.join(), 'undo brings its old colour back')
  await tap('색')
  await tap('보라')
  await sleep(300)
  await shot('21-recoloured')
  await tap('완료')

  // White, the remembered colour, and the kept signature in another colour.
  await pickTool('텍스트')
  await sleep(200)
  report(await app.evaluate(`Boolean(document.querySelector('.palette [aria-label="다른 색 직접 고르기"][aria-pressed=true]'))`), 'the last text colour is offered again')
  await tap('흰색')
  await type('흰 글자')
  await shot('22-white')
  report(await app.evaluate(`getComputedStyle(document.querySelector('.text-box')).backgroundColor !== 'rgb(255, 255, 255)' && document.body.innerText.includes('잘 보이지 않는 색')`), 'white text can be seen while typing')
  await tap('닫기')
  await pickTool('서명')
  await sleep(300)
  report(await app.evaluate(`document.querySelector('.palette [aria-label=보라]').getAttribute('aria-pressed') === 'true'`), 'the last signature colour is offered again')
  await tap('흰색')
  await sign()
  await shot('23-white-sign')
  await tap('다시 쓰기')
  await tap('주황')
  await sign()
  await app.evaluate(`document.querySelector('.check input').checked || document.querySelector('.check input').click()`)
  await tap('페이지에 넣기')
  await tap('삭제')
  await pickTool('서명')
  await sleep(300)
  await tap('하늘')
  await sleep(300)
  await shot('24-kept-colour')
  await tap('보관한 서명 넣기')
  const again = await app.evaluate(`JSON.parse(localStorage.getItem('docuedit.mobile.signature')).color`)
  report((await items()).length === 3 && again === '#0284c7', 'the kept signature can be used in another colour', again)
  await tap('삭제')

  // The narrowest phones, with the longest bar.
  await tapAt(...mid((await items())[0]))
  await app.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 2, mobile: true })
  await sleep(400)
  const fits = () => app.evaluate(`[...document.querySelectorAll('.item-bar button')].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().width >= 44) && document.documentElement.scrollWidth <= innerWidth`)
  report(await fits(), 'the text bar fits a 360px phone')
  await tap('완료')
  await pickTool('서명')
  await sleep(300)
  await shot('25-narrow')
  report(await app.evaluate(`(() => { const s = document.querySelector('.sheet-body').getBoundingClientRect(); return s.height <= innerHeight * 0.88 + 1 && [...document.querySelectorAll('.palette button')].every((b) => { const r = b.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 }) })()`), 'signing fits a 360x640 phone without scrolling')
  await tap('닫기')
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await sleep(300)
  await app.evaluate('window.shared = null')
  await tap('저장')
  await tap('1쪽을 PDF로 만들기')
  await until('made', `document.body.innerText.includes('PDF를 만들었습니다')`, 60)
  await tap('보내기')
  await until('shared', 'window.shared')
  const plain = Buffer.from(await app.evaluate('window.shared'), 'base64')
  writeFileSync(join(shots, 'plain.pdf'), plain)
  const plainDoc = await getDocument({ data: new Uint8Array(plain), verbosity: 0 }).promise
  const kept = (await (await plainDoc.getPage(1)).getTextContent()).items.map((x) => x.str).join('')
  report(kept.includes('850315-1234567'), 'signing an unmasked PDF keeps its own text')
  const ink = await inkIn(plain)
  report((ink.get('#0a7f8c') ?? 0) > 300 && (ink.get('#7c3aed') ?? 0) > 1000 && !ink.has('#111827'), 'the saved PDF has exactly the chosen colours', [...ink].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c}:${n}`).join(' '))
  // Correcting a photo: suggestion, corners by finger, looks, overlays, undo, and what the saved file holds.
  await tap('닫기')
  await tap('처음으로')
  await tap('작업 지우고 나가기')
  await pick([photo, pdf])
  await until('opened for correction', `document.querySelector('.count')?.textContent.includes('/ 2')`)
  await idle()
  await sleep(300)
  await shot('30-offer')
  report(await app.evaluate(`document.querySelector('.offer')?.textContent.includes('종이만 반듯하게')`), 'a photo with a sheet in it is offered a correction')
  await tap('보정하기')
  await until('corners', `document.body.innerText.includes('찾은 종이입니다')`)
  await sleep(300)
  const cornersNow = () => app.evaluate(`[...document.querySelectorAll('.corner')].map((b) => { const r = b.getBoundingClientRect(); return { u: +b.dataset.x, v: +b.dataset.y, x: r.x + r.width / 2, y: r.y + r.height / 2, size: r.width } })`)
  const suggested = await cornersNow()
  await shot('31-corners')
  report(suggested.length === 4 && suggested.every((c) => c.size >= 48 && Math.min(c.u, 1 - c.u) > 0.02 && Math.min(c.u, 1 - c.u) < 0.1), 'the paper is suggested, with finger-sized corners', suggested.map((c) => c.u.toFixed(3) + ',' + c.v.toFixed(3)).join(' '))
  const [c0] = suggested
  await touch('touchStart', [c0.x + 14, c0.y + 16])
  for (let i = 1; i <= 8; i += 1) await touch('touchMove', [c0.x + 14 + i * 5, c0.y + 16 + i * 6])
  await sleep(150)
  await shot('32-dragging')
  report(await app.evaluate(`Boolean(document.querySelector('.lens'))`), 'a magnified view shows the corner while it is dragged')
  await touch('touchEnd')
  await sleep(200)
  const pulledIn = (await cornersNow())[0]
  report(Math.abs(pulledIn.x - c0.x - 40) < 3 && Math.abs(pulledIn.y - c0.y - 48) < 3, 'the corner follows the finger', `${Math.round(pulledIn.x - c0.x)}, ${Math.round(pulledIn.y - c0.y)}`)
  const [far] = [(await cornersNow())[2]]
  await touch('touchStart', [pulledIn.x, pulledIn.y])
  for (let i = 1; i <= 8; i += 1) await touch('touchMove', [pulledIn.x + ((far.x + 40 - pulledIn.x) * i) / 8, pulledIn.y + ((far.y + 40 - pulledIn.y) * i) / 8])
  await touch('touchEnd')
  await sleep(200)
  const held = await cornersNow()
  report(held[0].x < far.x - 5 && held[0].y < far.y - 5, 'corners cannot be crossed')
  await tap('전체 사용')
  report((await cornersNow())[0].u === 0, 'the whole picture can be used')
  await tap('찾은 종이로')
  report(Math.abs((await cornersNow())[0].u - c0.u) < 0.001, 'the suggestion can be brought back')
  await tap('다음')
  await until('look', `document.querySelector('.page-sheet[data-look=document]')`)
  await sleep(300)
  await shot('33-look')
  await tap('흑백')
  await until('bw', `document.querySelector('.page-sheet[data-look=bw]')`)
  report(await app.evaluate(`(async () => { const i = document.querySelector('.page-sheet img'); const b = await createImageBitmap(await (await fetch(i.src)).blob()); const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); const d = c.getImageData(0, 0, b.width, b.height).data; let tint = 0; for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - d[k + 2]) > 12) tint += 1; return tint < d.length / 4000 })()`), 'black and white has no colour')
  await tap('보정 전 보기')
  report(await app.evaluate(`document.querySelector('.page-sheet').dataset.look === 'before'`), 'before and after can be compared')
  await tap('깨끗하게')
  await until('document', `document.querySelector('.page-sheet[data-look=document]')`)
  await tap('적용')
  await sleep(200)
  await idle()
  const shape = () => app.evaluate(`(() => { const r = document.querySelector('.page-sheet').getBoundingClientRect(); return r.width / r.height })()`)
  await sleep(300)
  await shot('34-corrected')
  report(Math.abs((await shape()) - 1191 / 1684) < 0.004, 'the corrected page has A4 proportions', (await shape()).toFixed(3))
  report(await app.evaluate(`!document.querySelector('.offer')`), 'the offer goes away once used')
  // Masked fresh on the corrected picture: the reference for masks carried through a correction.
  const spots = () => app.evaluate(`[...document.querySelectorAll('.page-sheet .mask')].map((m) => ['left', 'top', 'width', 'height'].map((k) => parseFloat(m.style[k])))`)
  const maskAll = async () => {
    await pickTool('가리기')
    await tap('자동으로 찾기')
    await tap('모든 페이지에서 찾아 가리기')
    await sleep(500)
    await idle(120)
    await tap('완료')
    await sleep(200)
  }
  await maskAll()
  const fresh = await spots()
  report(fresh.length === 3, 'numbers are found on the corrected picture', fresh.length)
  await tap('되돌리기')
  await tap('되돌리기')
  report(Math.abs((await shape()) - 2680 / 3668) < 0.004 && (await masks()) === 0, 'one undo brings the photo back', (await shape()).toFixed(3))
  await maskAll()
  await pickTool('텍스트')
  await sleep(300)
  await type('확인')
  await tap('페이지에 넣기')
  await tap('완료')
  await pickTool('보정')
  await until('corners again', `document.querySelector('.corner') && !document.body.innerText.includes('찾는 중')`)
  await sleep(300)
  await shot('35-masked-corners')
  await tap('다음')
  await until('look again', `document.querySelector('.page-sheet[data-look=document]')`)
  await sleep(200)
  await shot('36-masked-look')
  await tap('적용')
  await sleep(200)
  await idle()
  await sleep(300)
  const carried = await spots()
  await shot('37-masked-corrected')
  const hides = ([l, t, w, h]) => carried.some(([a, b, c, d]) => a <= l + 0.6 && b <= t + h * 0.3 && a + c >= l + w - 0.6 && b + d >= t + h * 0.7)
  report(carried.length === 3 && fresh.every(hides), 'masks stay on their numbers through a correction', JSON.stringify({ fresh: fresh[0], carried: carried[0] }))
  const [word1] = await items()
  report(word1?.text === '확인' && word1.inside && Math.abs(word1.u - 0.5) < 0.05, 'text keeps its place and stays on the paper')

  // A page of a text PDF: warned about, cut, and saved as a picture without the words that were cut away.
  await tap('다음 쪽')
  await pickTool('보정')
  await until('pdf corners', `document.querySelector('.corner') && !document.body.innerText.includes('찾는 중')`)
  report((await cornersNow()).every((c) => [0, 1].includes(c.u) && [0, 1].includes(c.v)), 'a PDF page starts from the whole page')
  for (const i of [2, 3]) {
    const c = (await cornersNow())[i]
    await touch('touchStart', [c.x, c.y])
    for (let k = 1; k <= 6; k += 1) await touch('touchMove', [c.x, c.y - k * 45])
    await touch('touchEnd')
    await sleep(150)
  }
  await tap('다음')
  await sleep(600)
  await shot('38-pdf-look')
  report(await app.evaluate(`document.body.innerText.includes('글자는 그림이 되어')`), 'a text PDF warns that its words become a picture')
  await until('pdf look', `document.querySelector('.page-sheet[data-look=none]')`)
  await tap('적용')
  await sleep(200)
  await idle()
  await sleep(300)
  await shot('39-pdf-cut')
  for (const [width, height] of [[360, 640], [320, 568]]) {
    await app.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
    await sleep(400)
    await tap('편집')
    await sleep(200)
    if (width === 360) await shot('40-narrow')
    report(await app.evaluate(`[...document.querySelectorAll('.tools button, .tray button')].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().width >= 48 && b.getBoundingClientRect().height >= 48) && document.documentElement.scrollWidth <= innerWidth`), `toolbar and edit menu fit a ${width}px phone`)
    await tap('편집')
    await sleep(150)
  }
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await sleep(300)
  await app.evaluate('window.shared = null')
  await tap('저장')
  await tap('2쪽을 PDF로 만들기')
  await until('made', `document.body.innerText.includes('PDF를 만들었습니다')`, 60)
  await tap('보내기')
  await until('shared', 'window.shared')
  const corrected = Buffer.from(await app.evaluate('window.shared'), 'base64')
  writeFileSync(join(shots, 'corrected.pdf'), corrected)
  const correctedDoc = await getDocument({ data: new Uint8Array(corrected), verbosity: 0 }).promise
  let words = ''
  for (let i = 1; i <= correctedDoc.numPages; i += 1) words += (await (await correctedDoc.getPage(i)).getTextContent()).items.map((x) => x.str).join('')
  const [, , pw, ph] = (await correctedDoc.getPage(1)).view
  report(words === '' && Math.abs(pw / ph - 595 / 842) < 0.004, 'the saved pages are the corrected pictures, with no words from the original', `${Math.round(pw)}x${Math.round(ph)}pt, ${Math.round(corrected.length / 1024)}KB`)
  // The desk is brown: any of it left in the photo's picture came from outside the paper. The PDF page is not
  // counted, because small text drawn on screen has coloured edges of its own.
  let desk = -1
  let pictures = 0
  for (const [, obj] of (await PDFDocument.load(corrected)).context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.lookup(PDFName.of('Filter')) !== PDFName.of('DCTDecode')) continue
    pictures += 1
    if (pictures > 1) continue
    const { data, width, height } = jpeg.decode(obj.contents, { useTArray: true, maxMemoryUsageInMB: 1024 })
    let n = 0
    for (let k = 0; k < data.length; k += 4) if (data[k] - data[k + 2] > 28 && data[k] < 175) n += 1
    desk = Math.max(desk, n / (width * height))
  }
  report(pictures === 2 && desk >= 0 && desk < 0.0005, 'nothing from outside the crop is in the saved file', `${pictures} pictures, desk colour ${(desk * 100).toFixed(3)}%`)

  report(outside.length === 0, 'nothing is requested from another site', outside.join(', '))
  report(errors.length === 0, 'no errors in the page', errors.join(' | '))
} finally {
  child.kill()
  if (server) await server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
