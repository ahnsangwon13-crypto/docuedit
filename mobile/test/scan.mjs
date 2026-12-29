// Opens invented tilted and shadowed photos in the built app, checks the suggested corners, and compares how many
// resident numbers automatic masking covers before and after correcting.
// node mobile/test/scan.mjs [screenshot dir]   PORT and DEBUG_PORT avoid clashes with other runs.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { connect, sleep } from '../../scripts/fontmatch-test/cdp.mjs'
import { CASES, makePhoto } from './photos.mjs'

const port = Number(process.env.PORT ?? 5193)
const debug = Number(process.env.DEBUG_PORT ?? 9398)
const shots = process.argv[2] ?? join(tmpdir(), 'docuedit-scan')
mkdirSync(shots, { recursive: true })
const server = await preview({ configFile: join(dirname(fileURLToPath(import.meta.url)), '..', 'vite.config.ts'), preview: { port } })
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const child = spawn(edge, ['--headless=new', `--remote-debugging-port=${debug}`, '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-scan-'))}`, `http://localhost:${port}/index.html`], { stdio: 'ignore' })
const only = process.env.ONLY?.split(',')
let failed = 0

/** Where a point of the flat document lands, given its four corners. */
function mapper(corners) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3
  const den = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den
  return (u, v) => {
    const w = g * u + h * v + 1
    return [((x1 - x0 + g * x1) * u + (x3 - x0 + h * x3) * v + x0) / w, ((y1 - y0 + g * y1) * u + (y3 - y0 + h * y3) * v + y0) / w]
  }
}

try {
  const app = await connect(debug)
  for (const d of ['DOM', 'Page']) await app.send(`${d}.enable`)
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  const until = async (expr, seconds = 60) => {
    for (let i = 0; i < seconds * 10; i += 1) {
      if (await app.evaluate(`Boolean(document.body) && Boolean(${expr})`)) return
      await sleep(100)
    }
    await app.screenshot(join(shots, 'stuck.png'))
    throw new Error(`timed out: ${expr}; ${await app.evaluate('document.body.innerText')}`)
  }
  const press = async (label) => {
    const ok = await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && (b.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)})).at(-1); if (!b || b.disabled) return false; b.click(); return true })()`)
    if (!ok) throw new Error(`no button ${label}: ${await app.evaluate('document.body.innerText')}`)
    await sleep(250)
  }
  const idle = () => until(`!document.querySelector('.busy-card')`, 120)
  const autoMask = async () => {
    await press('편집')
    await press('가리기')
    await press('자동으로 찾기')
    await press('모든 페이지에서 찾아 가리기')
    await sleep(300)
    await idle()
    await sleep(200)
    const boxes = await app.evaluate(`[...document.querySelectorAll('.page-sheet .mask')].map((m) => ['left', 'top', 'width', 'height'].map((k) => parseFloat(m.style[k]) / 100))`)
    await press('완료')
    return boxes
  }
  /** Numbers whose seven digits are all under masks, by nine points along each. */
  const covered = (boxes, secrets, map) =>
    secrets.filter(([l, t, r, b]) =>
      Array.from({ length: 9 }, (_, i) => map(l + ((r - l) * (i + 0.5)) / 9, (t + b) / 2)).every(([x, y]) => boxes.some(([bx, by, bw, bh]) => x >= bx && x <= bx + bw && y >= by && y <= by + bh))
    ).length
  await until(`document.querySelector('[data-testid=files]')`)
  const total = { before: 0, none: 0, document: 0, bw: 0, all: 0 }
  for (const c of CASES) {
    if (only && !only.includes(c.name)) continue
    await app.evaluate(`window.made = null; (${makePhoto.toString()})(${JSON.stringify(c)}).then((r) => (window.made = r)); 0`)
    await until('window.made')
    const { jpeg, secrets } = await app.evaluate('window.made')
    const file = join(shots, `${c.name}.jpg`)
    writeFileSync(file, Buffer.from(jpeg, 'base64'))
    const { result } = await app.send('DOM.getDocument')
    const { result: node } = await app.send('DOM.querySelector', { nodeId: result.root.nodeId, selector: '[data-testid=files]' })
    const opened = Date.now()
    await app.send('DOM.setFileInputFiles', { files: [file], nodeId: node.nodeId })
    await until(`document.querySelector('.count') && !document.querySelector('.busy-card')`)
    const openMs = Date.now() - opened
    const before = covered(await autoMask(), secrets, mapper(c.corners ?? [[0, 0], [1, 0], [1, 1], [0, 1]]))
    if (await app.evaluate(`document.querySelectorAll('.page-sheet .mask').length`)) await press('되돌리기')
    await press('편집')
    await press('보정')
    await until(`document.querySelector('.corner') && !document.body.innerText.includes('찾는 중')`)
    await sleep(300)
    const found = await app.evaluate(`[...document.querySelectorAll('.corner')].map((b) => [Number(b.dataset.x), Number(b.dataset.y)])`)
    const suggested = await app.evaluate(`document.body.innerText.includes('찾은 종이입니다')`)
    await app.screenshot(join(shots, `${c.name}-corners.png`))
    const truth = c.corners?.map(([x, y]) => [Math.min(1, x), Math.min(1, y)])
    const off = truth ? Math.max(...truth.map(([x, y], i) => Math.hypot((found[i][0] - x) * 0.75, found[i][1] - y))) * 100 : NaN
    const looks = {}
    if (secrets.length) {
      for (const [key, label] of [['none', '원래 색'], ['document', '깨끗하게'], ['bw', '흑백']]) {
        if (!(await app.evaluate(`Boolean(document.querySelector('.scan'))`))) {
          await press('편집')
          await press('보정')
        }
        await until(`document.querySelector('.corner') && !document.body.innerText.includes('찾는 중')`)
        if (!suggested && key === 'none') {
          looks.none = before
          continue
        }
        await press('다음')
        await press(label)
        const t = Date.now()
        await until(`document.querySelector('.page-sheet[data-look=${key}]')`)
        if (key === 'document') {
          await sleep(200)
          await app.screenshot(join(shots, `${c.name}-look.png`))
        }
        await press('적용')
        await sleep(200)
        await idle()
        const applied = Date.now() - t
        // Measured against the true paper, with the corners the app itself chose.
        const paper = mapper(c.corners)
        const flat = mapper(found)
        const inverse = (x, y) => {
          // The app's flat page is found by searching; the function is smooth, so a few Newton steps are enough.
          let u = 0.5, v = 0.5
          for (let i = 0; i < 25; i += 1) {
            const [px, py] = flat(u, v), [ax, ay] = flat(u + 1e-4, v), [bx, by] = flat(u, v + 1e-4)
            const a = (ax - px) / 1e-4, b = (bx - px) / 1e-4, cc = (ay - py) / 1e-4, dd = (by - py) / 1e-4, det = a * dd - b * cc
            u += (dd * (x - px) - b * (y - py)) / det
            v += (a * (y - py) - cc * (x - px)) / det
          }
          return [u, v]
        }
        const boxes = await autoMask()
        looks[key] = covered(boxes, secrets, (u, v) => inverse(...paper(u, v)))
        if (key === 'document') await app.screenshot(join(shots, `${c.name}-masked.png`))
        looks[`${key}Ms`] = applied
        while (await app.evaluate(`!document.querySelector('.top [aria-label="되돌리기"]').disabled`)) await press('되돌리기')
      }
      total.all += secrets.length
      total.before += before
      for (const k of ['none', 'document', 'bw']) total[k] += looks[k]
    } else await press('보정 그만두기')
    const right = c.name === 'full-scan' || c.name === 'no-paper' ? !suggested : suggested && off < 1.5
    // A miss is acceptable, a wrong suggestion is not.
    if (suggested && !right) failed += 1
    console.log(`${c.name.padEnd(13)} ${suggested ? `corners off by ${off.toFixed(1)}%` : 'no sheet suggested   '} open ${openMs}ms ${secrets.length ? `| found before ${before}/${secrets.length}, straightened ${looks.none}, clean ${looks.document}, b/w ${looks.bw} (apply ${looks.documentMs}ms)` : ''}${suggested && !right ? '  WRONG SUGGESTION' : ''}`)
    await app.evaluate(`window.onbeforeunload = null`)
    await press('처음으로')
    await press('작업 지우고 나가기')
  }
  console.log(`numbers fully covered: before ${total.before}, straightened ${total.none}, clean ${total.document}, black and white ${total.bw}, of ${total.all}`)
} finally {
  child.kill()
  await server.close()
}
console.log(failed ? `${failed} wrong suggestions` : 'no wrong suggestion')
process.exit(failed ? 1 : 0)
