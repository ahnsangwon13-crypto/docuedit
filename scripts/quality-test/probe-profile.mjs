// CPU profile of the renderer while a PDF opens; prints the functions with the most self time.
//   node scripts/quality-test/probe-profile.mjs <app dir> <pdf> [ms]
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const [appDir, pdf, ms = '4000'] = process.argv.slice(2)
const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const child = spawn(electron, [appDir, '--remote-debugging-port=9338', pdf], {
  env: { ...process.env, DOCUEDIT_USER_DATA: join(process.env.TEMP, 'docuedit-devdata') },
  stdio: 'ignore'
})
try {
  const c = await connect(9338)
  await c.send('Profiler.enable')
  await c.send('Profiler.setSamplingInterval', { interval: 500 })
  await sleep(1500)
  await c.send('Profiler.start')
  await sleep(Number(ms))
  const { result } = await c.send('Profiler.stop')
  const nodes = result.profile.nodes
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const self = new Map()
  const counts = new Map()
  for (const id of result.profile.samples) counts.set(id, (counts.get(id) ?? 0) + 1)
  for (const [id, n] of counts) {
    const node = byId.get(id)
    const f = node.callFrame
    const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber}`
    self.set(key, (self.get(key) ?? 0) + n)
  }
  const total = result.profile.samples.length
  console.log('samples', total)
  for (const [key, n] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(((n / total) * 100).toFixed(1)).padStart(5), key)
  c.ws.close()
} finally {
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}
