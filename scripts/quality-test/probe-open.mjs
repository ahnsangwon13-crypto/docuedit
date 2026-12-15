// Opens a PDF in a throwaway DocuEdit instance and logs loading state and console errors each second.
//   node scripts/quality-test/probe-open.mjs <app dir> <pdf> [seconds]
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const [appDir, pdf, seconds = '25'] = process.argv.slice(2)
const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const child = spawn(electron, [appDir, '--remote-debugging-port=9337', pdf], {
  env: { ...process.env, DOCUEDIT_USER_DATA: join(process.env.TEMP, 'docuedit-devdata') },
  stdio: 'ignore'
})
try {
  const c = await connect(9337)
  c.on((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') console.log('EXC', msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text)
    if (msg.method === 'Runtime.consoleAPICalled' && /error|warn/.test(msg.params.type)) {
      console.log('CONSOLE', msg.params.type, msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300))
    }
  })
  await c.send('Runtime.enable')
  for (let i = 0; i < Number(seconds); i += 1) {
    const s = await c.evaluate(`(async () => {
      const t0 = performance.now()
      const cv = document.createElement('canvas'); cv.width = 400; cv.height = 400
      const blobMs = await Promise.race([
        new Promise((r) => cv.toBlob(() => r(Math.round(performance.now() - t0)), 'image/png')),
        new Promise((r) => setTimeout(() => r('>3000'), 3000))
      ])
      const frames = await Promise.race([
        new Promise((r) => requestAnimationFrame(() => r('raf ' + Math.round(performance.now() - t0)))),
        new Promise((r) => setTimeout(() => r('no raf in 1s'), 1000))
      ])
      return { busy: document.querySelector('.busy-mask')?.textContent ?? '', cards: document.querySelectorAll('.page-card').length, blobMs, step: window.__STEP, vis: document.visibilityState, frames }
    })()`)
    console.log(i, JSON.stringify(s))
    await sleep(1000)
  }
  c.ws.close()
} finally {
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}
