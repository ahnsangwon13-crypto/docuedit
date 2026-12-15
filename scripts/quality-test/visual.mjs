// Screenshots of a generated vector PDF and 300 DPI scan at 100% and ~200% zoom, and (with --overlays) a text
// box, a signature and a 수정하기 edit before and after rotating, plus PNG/PDF saves of the edited page.
//   node scripts/quality-test/make-scan.mjs 1; npx electron scripts/quality-test/make-vector.cjs 1
//   node scripts/quality-test/visual.mjs <app dir with out/> <tag> [--overlays]
// Files go to %TEMP%\docuedit-quality-<tag>-*.png. Uses a throwaway profile and kills the instance after.
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const [appDir, tag, flag] = process.argv.slice(2)
const overlays = flag === '--overlays'
const temp = process.env.TEMP
const q = join(temp, 'docuedit-quality')
const out = (name) => join(temp, `docuedit-quality-${tag}-${name}.png`)
const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const child = spawn(
  electron,
  [appDir, '--remote-debugging-port=9336', '--inspect=9339', join(q, 'vector-1.pdf'), join(q, 'scan-1.pdf')],
  { env: { ...process.env, DOCUEDIT_USER_DATA: join(temp, 'docuedit-devdata') }, stdio: 'ignore' }
)

async function patchSaveDialog() {
  const list = await (await fetch('http://127.0.0.1:9339/json/list')).json()
  const ws = new WebSocket(list[0].webSocketDebuggerUrl)
  await new Promise((resolve) => (ws.onopen = resolve))
  const expression = `(() => {
    const req = process.getBuiltinModule('module').createRequire(process.execPath)
    const { dialog } = req('electron')
    const path = req('path')
    dialog.showSaveDialog = async (...args) => {
      const opts = args.find((a) => a && a.defaultPath) || {}
      globalThis.__savedCount = (globalThis.__savedCount || 0) + 1
      return { canceled: false, filePath: path.join(process.env.TEMP, 'docuedit-quality-${tag}-saved' + globalThis.__savedCount + '-' + path.basename(opts.defaultPath || 'out')) }
    }
    return 'ok'
  })()`
  const reply = new Promise((resolve) => (ws.onmessage = (e) => resolve(JSON.parse(e.data))))
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
  const r = await reply
  ws.close()
  return r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails?.exception?.description ?? r)
}

const report = {}
try {
  const c = await connect(9336)
  const js = (fn, ...args) => c.evaluate(`(${fn})(${args.map((a) => JSON.stringify(a)).join(',')})`)
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false })
  await c.send('Input.setInterceptDrags', { enabled: true })
  const idle = async () => {
    for (let i = 0; i < 400; i += 1) {
      const ok = await js(() => !document.querySelector('.busy-mask') && document.querySelectorAll('.doc-tab').length >= 2)
      if (ok) return
      await sleep(100)
    }
    throw new Error('app stayed busy')
  }
  const button = (title) =>
    js((t) => {
      const all = [...document.querySelectorAll('button, [role="menuitem"]')]
      const el =
        all.find((b) => (b.title || '').startsWith(t)) ??
        all.find((b) => b.textContent?.trim() === t) ??
        all.find((b) => b.textContent?.includes(t))
      if (!el) return false
      el.click()
      return true
    }, title)
  const selectTab = (name) =>
    js((n) => {
      const el = [...document.querySelectorAll('.doc-tab-name')].find((x) => x.textContent === n)
      el?.click()
      return Boolean(el)
    }, name)
  const pageInfo = () =>
    js(() => {
      const inner = document.querySelector('.stage-inner').getBoundingClientRect()
      const canvas = document.querySelector('canvas.page-image')
      return { left: inner.left, top: inner.top, width: inner.width, height: inner.height, canvas: [canvas.width, canvas.height] }
    })
  const toClient = async (x, y, pageWidth) => {
    const r = await pageInfo()
    const s = r.width / pageWidth
    return { x: r.left + x * s, y: r.top + y * s }
  }

  await idle()
  await sleep(800)
  for (const [kind, file] of process.env.ONLY_OVERLAYS ? [] : [['vector', 'vector-1.pdf'], ['scan', 'scan-1.pdf']]) {
    await selectTab(file)
    await sleep(400)
    await button('창에 맞춤')
    await sleep(800)
    await c.screenshot(out(`${kind}-100`))
    const fit = await pageInfo()
    for (let i = 0; i < 3; i += 1) await button('확대')
    await sleep(2000)
    await c.screenshot(out(`${kind}-200`))
    report[kind] = { fit, zoomed: await pageInfo() }
  }

  if (overlays) {
    console.error('patch dialog:', await patchSaveDialog())
    await selectTab('vector-1.pdf')
    await sleep(300)
    await button('창에 맞춤')
    await sleep(500)
    const W = 1190
    // Text box.
    await button('텍스트')
    await sleep(200)
    let a = await toClient(700, 1420, W)
    let b = await toClient(1080, 1480, W)
    await c.drag(a.x, a.y, b.x, b.y)
    await sleep(300)
    report.textBox = await js(() => {
      const area = document.querySelector('textarea.overlay-text')
      if (!area) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(area, '글상자 위치 확인 ABC')
      area.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    })
    await sleep(300)
    await button('선택')
    await sleep(300)
    // Signature.
    await button('서명')
    await sleep(500)
    const pad = await js(() => document.querySelector('.signature-dialog canvas')?.getBoundingClientRect().toJSON())
    if (pad) {
      await c.drag(pad.left + 30, pad.top + pad.height * 0.7, pad.left + pad.width * 0.5, pad.top + pad.height * 0.3)
      await c.drag(pad.left + pad.width * 0.5, pad.top + pad.height * 0.3, pad.left + pad.width - 30, pad.top + pad.height * 0.6)
      await button('페이지에 붙이기')
      await sleep(300)
      a = await toClient(900, 1580, W)
      await c.click(a.x, a.y)
      await sleep(400)
    }
    await c.key('Escape', 'Escape', 27)
    await sleep(200)
    // 수정하기 on the heading (16pt at 20mm/18mm margins).
    await button('수정하기')
    await sleep(200)
    let hit = false
    for (let i = 0; i < 90 && !hit; i += 1) {
      const p = await toClient(200, 128, W)
      await c.mouse('mouseMoved', p.x, p.y, { button: 'none' })
      await sleep(150)
      hit = await js(() => Boolean(document.querySelector('.hit-text')))
      if (!hit) await sleep(350)
    }
    report.ocrReady = hit
    if (hit) {
      const from = await toClient(118, 128, W)
      const to = await toClient(420, 128, W)
      await c.drag(from.x, from.y, to.x, to.y)
      await sleep(1500)
      await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 })
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 })
      await c.send('Input.insertText', { text: '수정된제목' })
      await sleep(300)
      const empty = await toClient(600, 900, W)
      await c.click(empty.x, empty.y)
      await sleep(500)
    }
    await button('선택')
    await sleep(300)
    await c.screenshot(out('overlays-100'))
    report.overlays = await js(() => [...document.querySelectorAll('[data-overlay-id]')].map((el) => el.getBoundingClientRect().toJSON()))
    for (let i = 0; i < 3; i += 1) await button('확대')
    await sleep(2000)
    await c.screenshot(out('overlays-200'))
    await button('창에 맞춤')
    await sleep(500)

    const save = async (label) => {
      await button('다른 저장 방법')
      await sleep(300)
      await button(label)
      for (let i = 0; i < 300; i += 1) {
        await sleep(200)
        if (await js(() => !document.querySelector('.busy-mask'))) break
      }
      await sleep(500)
    }
    await save('PNG로 저장')
    await save('다른 이름으로 저장')
    await button('페이지 오른쪽으로 회전')
    await sleep(2500)
    await c.screenshot(out('rotated-100'))
    for (let i = 0; i < 3; i += 1) await button('확대')
    await sleep(2500)
    await c.screenshot(out('rotated-200'))
    report.rotated = await pageInfo()
    await button('창에 맞춤')
    await sleep(400)
    await save('PNG로 저장')
  }
  console.log(JSON.stringify(report))
  c.ws.close()
} finally {
  child.kill()
  await sleep(500)
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}
