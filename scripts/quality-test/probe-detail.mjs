// Prints event.detail of pointerdown/mousedown for CDP clicks with clickCount 1..3 in a DocuEdit build.
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const child = spawn(electron, [process.argv[2], '--remote-debugging-port=9341'], {
  env: { ...process.env, DOCUEDIT_USER_DATA: join(process.env.TEMP, 'docuedit-devdata') },
  stdio: 'ignore'
})
try {
  const c = await connect(9341)
  await sleep(1500)
  await c.evaluate(`(() => { window.__d = []; for (const t of ['pointerdown', 'mousedown']) window.addEventListener(t, (e) => window.__d.push(t + ':' + e.detail), true) })()`)
  for (const count of [1, 2, 3]) {
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 300, y: 300, button: 'left', buttons: 1, clickCount: count })
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 300, y: 300, button: 'left', buttons: 0, clickCount: count })
    await sleep(60)
  }
  console.log(await c.evaluate('window.__d.join(" ")'))
  c.ws.close()
} finally {
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}
