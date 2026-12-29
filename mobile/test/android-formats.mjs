// Opens every document format in the installed Android app, through the phone's own file screen.
// node mobile/test/android-formats.mjs <app.apk> <folder with samples> [screenshot dir]
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [apk, dir] = process.argv.slice(2)
const shots = process.argv[4] ?? join(tmpdir(), 'docuedit-android-formats')
mkdirSync(shots, { recursive: true })
const exe = process.env.ADB ?? join(process.env.LOCALAPPDATA, 'docuedit-android', 'sdk', 'platform-tools', 'adb.exe')
const device = process.env.DEVICE ? ['-s', process.env.DEVICE] : []
const APP = 'com.docuedit.app'
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const adb = (...args) => {
  for (let i = 0; ; i += 1) {
    try {
      return execFileSync(exe, [...device, ...args], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      // A busy emulator drops single connections.
      if (i === 5) throw error
      pause(4000)
    }
  }
}
const sh = (command) => adb('shell', `${command} || true`).toString()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const shot = (name) => writeFileSync(join(shots, `${name}.png`), adb('exec-out', 'screencap', '-p'))
let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`)
}
const nodes = () => {
  sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1')
  return [...adb('exec-out', 'cat', '/sdcard/ui.xml').toString('utf8').matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const get = (key) => tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? ''
    const [x1, y1, x2, y2] = (get('bounds').match(/\d+/g) ?? [0, 0, 0, 0]).map(Number)
    return { text: get('text') || get('content-desc'), x: (x1 + x2) / 2, y: (y1 + y2) / 2, wide: x2 > x1 }
  })
}
const tap = async (what, seconds = 25) => {
  let all = []
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(400)) {
    all = nodes()
    const hit = all.filter((n) => what.test(n.text) && n.wide).at(-1)
    if (!hit) continue
    sh(`input tap ${Math.round(hit.x)} ${Math.round(hit.y)}`)
    return sleep(900)
  }
  shot('stuck')
  throw new Error(`not on screen: ${what}; saw ${all.map((n) => n.text).filter(Boolean).join(' / ')}`)
}

adb('install', '-r', apk)
sh(`pm clear ${APP}; rm -rf /sdcard/Download/*`)
const files = readdirSync(dir).filter((f) => /\.(docx?|xlsx?|pptx?|hwpx?)$/i.test(f)).sort()
for (const f of files) adb('push', join(dir, f), `/sdcard/Download/${f}`)
sh('logcat -c')
sh(`am start -W -n ${APP}/.MainActivity`)
let pages = 0
const steps = []
for (const f of files) {
  await tap(pages ? /^추가$/ : /^서류 열기$/, 40)
  await sleep(1500)
  const exact = new RegExp(`^${f.replace('.', '\\.')}$`)
  for (let i = 0; i < 4 && !nodes().some((n) => exact.test(n.text)); i += 1) {
    // Further down the list?
    sh('input swipe 540 1700 540 900 300')
    await sleep(700)
  }
  if (!nodes().some((n) => exact.test(n.text))) {
    // The first time the file screen shows recent files, not the downloads.
    await tap(/Show roots|루트 표시/i, 5).catch(() => undefined)
    await tap(/^(Downloads|다운로드)$/i, 8).catch(() => undefined)
  }
  await tap(exact)
  const start = Date.now()
  let now = pages
  let message = ''
  let took = ''
  if (/\.(docx?|xlsx?|pptx?)$/.test(f)) {
    // Reading the screen slows the phone a lot, so the conversion is followed through the app's log.
    for (let i = 0; i < 300; i += 1) {
      await sleep(1000)
      if (/@@(done|failed)/.test(sh('logcat -d -s DocuEditOffice'))) break
    }
    took = `converted in ${((Date.now() - start) / 1000).toFixed(0)}s, starts ${sh('logcat -d -s DocuEditOffice').split(/: start\b/).length - 1}`
  } else await sleep(4000)
  for (let i = 0; i < 400; i += 1) {
    const texts = nodes().map((n) => n.text)
    const at = texts.map((t) => t.match(/^(\d+)쪽$/)?.[1]).find(Boolean)
    const busy = texts.some((t) => /바꾸는 중|준비 중|불러오는 중|\d+\/\d+쪽|\d+\/\d+ 페이지/.test(t))
    message = texts.find((t) => /다를 수 있습니다|못했습니다|없습니다/.test(t)) ?? message
    if (!busy && at && Number(at) > pages) { now = Number(at); break }
    if (!busy && /못했습니다|없습니다/.test(message)) break
    await sleep(500)
  }
  report(now > pages, f, `${took} ${message}`)
  steps.push(`== ${f}`, ...sh('logcat -d -s DocuEditOffice').split('\n').filter((l) => /start|reuse|unpacked|ready|converting|converted|failed/.test(l)))
  sh('logcat -c')
  await sleep(700)
  shot(f)
  if (now > pages) {
    // Opened pages are shown from the first new one; count the rest on the page list.
    await tap(/^페이지$/)
    pages = Number(nodes().map((n) => n.text.match(/^페이지 (\d+)쪽$/)?.[1]).find(Boolean) ?? now)
    await tap(/^닫기$/)
  }
}
console.log('pages', pages)
console.log('engine memory while kept:', sh('grep VmRSS /proc/$(pgrep -f libnode.so | head -1)/status').trim())
await sleep(70_000)
report(!sh('pgrep -f office-node.cjs | grep -v $$').trim().match(/\d{3,}/), 'the engine is stopped when idle')
report(!/android\.permission\.INTERNET/.test(sh(`dumpsys package ${APP} | grep permission`)), 'the app has no internet permission')
console.log(steps.map((l) => l.replace(/^\S+ (\S+).*?: /, '$1 ')).join('\n'))
const log = sh(`logcat -d --pid=$(pidof ${APP})`).split('\n').filter((l) => /FATAL|Uncaught|office (engine|conversion)/.test(l))
console.log(log.slice(0, 6).join('\n'))
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
