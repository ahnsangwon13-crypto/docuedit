// Clicking, dragging and triple-clicking recognized text copies it with the right word spacing.
//   node scripts/win-ocr-test/make-spacing-samples.mjs
//   $env:WINOCR_DIR="$env:TEMP\docuedit-winocr-spacing"; node --experimental-strip-types scripts/win-ocr-test/spacing.ts collect
//   node scripts/quality-test/ocr-copy.mjs <app dir with out/>
// Writes the system clipboard; the caller restores it. Uses a throwaway profile and kills the instance after.
import { spawn, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const appDir = process.argv[2]
const dir = join(process.env.TEMP, 'docuedit-winocr-spacing')
const page = 's300-malgungothic'
const file = join(dir, `${page}.png`)
const saved = JSON.parse(readFileSync(join(dir, 'spacing-words.json'), 'utf8'))[page]
const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const child = spawn(electron, [appDir, '--remote-debugging-port=9340', file], {
  env: { ...process.env, DOCUEDIT_USER_DATA: join(process.env.TEMP, 'docuedit-devdata') },
  stdio: 'ignore'
})

function clipboard() {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw'])
    .toString('utf8')
    .replace(/\r?\n$/, '')
}

const results = []
try {
  const c = await connect(9340)
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false })
  await c.send('Input.setInterceptDrags', { enabled: true })
  const js = (fn, ...args) => c.evaluate(`(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`)
  for (let i = 0; i < 200 && !(await js(() => Boolean(document.querySelector('canvas.page-image')) && !document.querySelector('.busy-mask'))); i += 1) await sleep(100)
  let pageWidth = 0
  for (let i = 0; i < 20 && !pageWidth; i += 1) {
    pageWidth = await js(() => {
      const img = document.querySelector('.page-card img')
      return img ? Number(img.style.aspectRatio.split('/')[0]) : 0
    })
  }
  const toClient = async (x, y) => {
    let r
    for (let i = 0; i < 20 && !r; i += 1) r = await js(() => document.querySelector('.stage-inner')?.getBoundingClientRect().toJSON())
    const s = r.width / pageWidth
    return { x: r.left + x * s, y: r.top + y * s }
  }
  const find = (text, nth = 0) => saved.filter((w) => w.text === text)[nth]
  const toast = () => js(() => document.querySelector('.toast')?.textContent ?? '')

  const first = find('사람은')
  for (let i = 0; i < 120; i += 1) {
    const p = await toClient(first.x + first.width / 2, first.y + first.height / 2)
    await c.mouse('mouseMoved', p.x, p.y, { button: 'none' })
    await sleep(150)
    if (await js(() => Boolean(document.querySelector('.hit-text')))) break
    await sleep(350)
  }

  let p = await toClient(first.x + first.width / 2, first.y + first.height / 2)
  await c.click(p.x, p.y)
  await sleep(500)
  results.push({ action: 'click 사람은', toast: await toast(), clipboard: clipboard() })

  // The first 위 is in 본인은 위 사업의; the second starts 위 사람은 아래와 같이 신청합니다.
  const a = find('위', 1)
  const b = saved.find((w) => w.text === '신청합니다.' && w.line === a.line)
  const from = await toClient(a.x + 2, a.y + a.height / 2)
  const to = await toClient(b.x + b.width - 2, b.y + b.height / 2)
  await c.drag(from.x, from.y, to.x, to.y)
  await sleep(500)
  results.push({ action: 'drag line', toast: await toast(), clipboard: clipboard() })

  const row = find('계약', 0)
  p = await toClient(row.x + row.width / 2, row.y + row.height / 2)
  for (const count of [1, 2, 3]) {
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: count })
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: count })
    await sleep(60)
  }
  await sleep(500)
  results.push({ action: 'triple-click 계약 line', toast: await toast(), clipboard: clipboard() })
  console.log(JSON.stringify(results, null, 1))
  c.ws.close()
} finally {
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}
