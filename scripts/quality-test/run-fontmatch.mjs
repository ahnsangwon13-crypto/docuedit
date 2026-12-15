// Starts a throwaway DocuEdit instance with the fontmatch samples, runs scripts/fontmatch-test/run.mjs, then kills it.
//   node scripts/quality-test/run-fontmatch.mjs <app dir with out/>
import { spawn, execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const appDir = process.argv[2]
const dir = join(process.env.TEMP, 'docuedit-fontmatch')
const files = readdirSync(dir).filter((name) => name.endsWith('.png')).map((name) => join(dir, name))
const sample = join(process.env.TEMP, 'docuedit-sample.png')
const electron = join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe')
const app = spawn(electron, [appDir, '--remote-debugging-port=9334', ...files, sample], {
  env: { ...process.env, DOCUEDIT_USER_DATA: join(process.env.TEMP, 'docuedit-devdata') },
  stdio: 'ignore'
})
try {
  await new Promise((resolve) => setTimeout(resolve, 6000))
  const run = spawn(process.execPath, [join('scripts', 'fontmatch-test', 'run.mjs')], { stdio: 'inherit' })
  const code = await new Promise((resolve) => run.on('exit', resolve))
  process.exitCode = code ?? 1
} finally {
  try {
    execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
  } catch {
    /* already gone */
  }
}
