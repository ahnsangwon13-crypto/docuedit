// Opens every document format in the built app and checks pages, content and that nothing leaves the site.
// node mobile/test/formats.mjs <folder with samples> [screenshot dir]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { connect, sleep } from '../../scripts/fontmatch-test/cdp.mjs'

const PORT = 5183
const dir = resolve(process.argv[2])
const shots = process.argv[3] ?? join(tmpdir(), 'docuedit-formats-app')
mkdirSync(shots, { recursive: true })
const site = process.env.MOBILE_URL ?? `http://localhost:${PORT}/`
const server = await preview({ configFile: join(dirname(fileURLToPath(import.meta.url)), '..', 'vite.config.ts'), preview: { port: PORT } })
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const child = spawn(edge, ['--headless=new', '--remote-debugging-port=9388', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-formats-'))}`, `${site}index.html`], { stdio: 'ignore' })
let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`)
}
try {
  const app = await connect(9388)
  const outside = []
  app.on((m) => {
    if (m.method === 'Network.requestWillBeSent' && !m.params.request.url.startsWith(site) && !/^(blob|data):/.test(m.params.request.url)) outside.push(m.params.request.url)
  })
  app.on((m) => {
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') console.log('      note:', m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 200))
  })
  await app.send('Runtime.enable')
  await app.send('Network.enable')
  await app.send('DOM.enable')
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  const count = () => app.evaluate(`Number(document.querySelector('.count')?.textContent.split('/')[1] ?? 0)`)
  for (let i = 0; i < 100 && !(await app.evaluate(`Boolean(document.querySelector('[data-testid=files]'))`)); i += 1) await sleep(300)
  report(await app.evaluate('crossOriginIsolated'), 'page is isolated, so the Office engine may run')
  // FLAKY=1 breaks the first request of every engine file, OFFLINE=1 all of them.
  if (process.env.FLAKY || process.env.OFFLINE) {
    await app.evaluate(`(() => { const real = window.fetch, seen = new Set(); window.fetch = (u, o) => { const k = String(u); if (k.includes('/engines/') && (${Boolean(process.env.OFFLINE)} || !seen.has(k))) { seen.add(k); return Promise.reject(new TypeError('Failed to fetch')) } return real(u, o) } })()`)
  }
  let pages = 0
  for (const name of readdirSync(dir).filter((f) => /\.(docx?|xlsx?|pptx?|hwpx?)$/i.test(f)).sort()) {
    const { result } = await app.send('DOM.getDocument')
    const { result: node } = await app.send('DOM.querySelector', { nodeId: result.root.nodeId, selector: '[data-testid=files]' })
    const start = Date.now()
    await app.send('DOM.setFileInputFiles', { files: [join(dir, name)], nodeId: node.nodeId })
    await sleep(600)
    for (let i = 0; i < 1500 && (await app.evaluate(`Boolean(document.querySelector('.busy-card'))`)); i += 1) await sleep(300)
    const now = await count()
    const toast = await app.evaluate(`document.querySelector('.toast')?.textContent ?? ''`)
    report(now > pages, name, `${now - pages} pages, ${((Date.now() - start) / 1000).toFixed(1)}s, ${toast}`)
    pages = now
    await sleep(500)
    await app.screenshot(join(shots, `${name}.png`))
  }
  report(outside.length === 0, 'nothing is requested from another site', outside.join(', '))
} finally {
  child.kill()
  await server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
