// Times opening a PDF in a DocuEdit build and reports memory once it is shown.
//   node scripts/quality-test/open-time.mjs <app dir with out/> <pdf> [screenshot.png]
// Uses a throwaway profile (DOCUEDIT_USER_DATA) and its own debugging port; kills the instance after.
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const [appDir, pdf, shot] = process.argv.slice(2)
const port = 9335
const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const child = spawn(electron, [appDir, `--remote-debugging-port=${port}`, pdf], {
  env: { ...process.env, DOCUEDIT_USER_DATA: join(process.env.TEMP, 'docuedit-devdata') },
  stdio: 'ignore'
})

function memoryMb() {
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${child.pid} or ProcessId=${child.pid}" | ForEach-Object { (Get-Process -Id $_.ProcessId).PrivateMemorySize64 } | Measure-Object -Sum).Sum`
  ])
  return Math.round(Number(String(out).trim()) / 1024 / 1024)
}

try {
  const c = await connect(port)
  const js = (expr) => c.evaluate(expr)
  let started = null
  let firstPage = null
  let done = null
  for (let i = 0; i < 4000 && done === null; i += 1) {
    const s = await js(`({ t: performance.now(), busy: document.querySelector('.busy-mask')?.textContent ?? '', cards: document.querySelectorAll('.page-card').length, page: !!document.querySelector('canvas.page-image') })`)
    if (started === null && s.busy) started = s.t
    if (firstPage === null && s.page) firstPage = s.t
    if (s.cards > 0 && !s.busy && s.page) done = s.t
    else await sleep(25)
  }
  await sleep(1500)
  const raster = await js(`(async () => { const c = document.querySelector('canvas.page-image'); return { canvas: c ? [c.width, c.height] : null } })()`)
  const mem = memoryMb()
  if (shot) await c.screenshot(shot)
  console.log(JSON.stringify({ pdf, openMs: done !== null && started !== null ? Math.round(done - started) : null, firstPageMs: firstPage !== null && started !== null ? Math.round(firstPage - started) : null, memoryMb: mem, ...raster }))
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
