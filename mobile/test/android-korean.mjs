// Types Hangul on the phone's own Korean keyboard, key by key, and checks what lands on the page.
// Needs a phone set to Korean with the app installed and test-doc.pdf in Download (android.mjs leaves both).
// node mobile/test/android-korean.mjs [screenshot dir]
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const shots = process.argv[2] ?? join(tmpdir(), 'docuedit-android')
mkdirSync(shots, { recursive: true })
const exe = process.env.ADB ?? join(process.env.LOCALAPPDATA, 'docuedit-android', 'sdk', 'platform-tools', 'adb.exe')
const adb = (...args) => execFileSync(exe, args, { maxBuffer: 1 << 28 })
const sh = (command) => adb('shell', command).toString()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const shot = (name) => writeFileSync(join(shots, `${name}.png`), adb('exec-out', 'screencap', '-p'))
const nodes = () => {
  sh('uiautomator dump --windows /sdcard/ui.xml >/dev/null 2>&1 || uiautomator dump /sdcard/ui.xml >/dev/null 2>&1')
  return [...adb('exec-out', 'cat', '/sdcard/ui.xml').toString('utf8').matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const get = (key) => tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? ''
    const [x1, y1, x2, y2] = (get('bounds').match(/-?\d+/g) ?? [0, 0, 0, 0]).map(Number)
    return { text: get('text') || get('content-desc'), pkg: get('package'), x: (x1 + x2) / 2, y: (y1 + y2) / 2, w: x2 - x1 }
  })
}
const find = async (what, seconds = 20) => {
  let all = []
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(400)) {
    all = nodes()
    const hit = all.filter((n) => (what instanceof RegExp ? what.test(n.text) : n.text === what) && n.w > 0).at(-1)
    if (hit) return hit
  }
  shot('stuck')
  throw new Error(`not on screen: ${what}; saw: ${all.map((n) => n.text).filter(Boolean).join(' / ')}`)
}
const tapAt = async (x, y, wait = 700) => {
  sh(`input tap ${Math.round(x)} ${Math.round(y)}`)
  await sleep(wait)
}
const tap = async (what, seconds) => {
  const n = await find(what, seconds)
  await tapAt(n.x, n.y)
}

sh('am force-stop com.docuedit.app; am start -W -n com.docuedit.app/.MainActivity')
await tap('서류 열기', 40)
await sleep(1500)
await tap(/^test-doc\.pdf$/, 15)
await find('1쪽', 40)
await tap('편집')
await tap('텍스트')
await sleep(2500)
shot('k1-keyboard')
// Rows of the two-set Korean layout, read from the key names the keyboard announces.
const keys = new Map(nodes().filter((n) => n.pkg.includes('inputmethod')).map((n) => [n.text.replace(/ \d$/, ''), n]))
// The keyboard announces its keys by letter name; these spell the text checked below.
const wanted = '기역 아 니은 아 디귿 아 히읗 아 니은 기역 으 리을'.split(' ')
const missing = [...new Set(wanted)].filter((k) => !keys.has(k))
if (missing.length) {
  console.log(`keys announced: ${[...keys.keys()].filter(Boolean).slice(0, 60).join(' ')}`)
  throw new Error(`no such keys: ${missing.join(' ')}`)
}
for (const k of wanted) await tapAt(keys.get(k).x, keys.get(k).y, 250)
await sleep(600)
shot('k2-typed')
await tap('페이지에 넣기')
await find('고치기')
await sleep(500)
shot('k3-placed')
const placed = nodes().some((n) => n.text === '가나다한글')
console.log(placed ? 'PASS  Hangul typed on the Korean keyboard is composed and placed: 가나다한글' : `FAIL  saw: ${nodes().map((n) => n.text).filter(Boolean).join(' / ')}`)
process.exit(placed ? 0 : 1)
