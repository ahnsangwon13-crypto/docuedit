// Uses the installed release app on a running emulator or phone the way a person would, through adb.
// node mobile/test/android.mjs <app.apk> <text.pdf> <photo.jpg> [screenshot dir]
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const [apk, pdf, photo] = process.argv.slice(2)
const shots = process.argv[5] ?? join(tmpdir(), 'docuedit-android')
mkdirSync(shots, { recursive: true })
const exe = process.env.ADB ?? join(process.env.LOCALAPPDATA, 'docuedit-android', 'sdk', 'platform-tools', 'adb.exe')
const APP = 'com.docuedit.app'
const adb = (...args) => execFileSync(exe, args, { maxBuffer: 1 << 28 })
const sh = (command) => adb('shell', command).toString()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${detail}`}`)
}
const shot = (name) => writeFileSync(join(shots, `${name}.png`), adb('exec-out', 'screencap', '-p'))
const nodes = () => {
  sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1')
  const xml = adb('exec-out', 'cat', '/sdcard/ui.xml').toString('utf8')
  return [...xml.matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const get = (key) => tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? ''
    const [x1, y1, x2, y2] = (get('bounds').match(/\d+/g) ?? [0, 0, 0, 0]).map(Number)
    return { text: get('text') || get('content-desc'), pkg: get('package'), cls: get('class'), x1, y1, x2, y2, x: (x1 + x2) / 2, y: (y1 + y2) / 2 }
  })
}
const find = async (what, seconds = 20) => {
  const match = what instanceof RegExp ? (t) => what.test(t) : (t) => t === what
  let all = []
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(400)) {
    all = nodes()
    const hit = all.filter((n) => match(n.text) && n.x2 > n.x1).at(-1)
    if (hit) return hit
  }
  shot('stuck')
  throw new Error(`not on screen: ${what}; saw: ${all.map((n) => n.text).filter(Boolean).join(' / ')}`)
}
const tapAt = async (x, y) => {
  sh(`input tap ${Math.round(x)} ${Math.round(y)}`)
  await sleep(700)
}
const tap = async (what, seconds) => {
  const n = await find(what, seconds)
  await tapAt(n.x, n.y)
}

adb('install', '-r', apk)
sh(`pm clear ${APP}; rm -rf /sdcard/Download/*`)
adb('push', pdf, '/sdcard/Download/test-doc.pdf')
adb('push', photo, '/sdcard/Download/test-photo.jpg')
for (const f of ['test-doc.pdf', 'test-photo.jpg']) sh(`content call --uri content://media --method scan_file --arg /sdcard/Download/${f}`)
sh('logcat -c')
sh(`am start -W -n ${APP}/.MainActivity`)
await find('서류 열기', 40)
shot('1-home')
report(!/android\.permission\.INTERNET/.test(sh(`dumpsys package ${APP} | grep permission`)), 'the app has no internet permission')

const pick = async (name) => {
  const seen = await find(new RegExp(`${name}|Files|파일|Show roots|Browse`), 15)
  if (!seen.text.includes(name)) await tapAt(seen.x, seen.y)
  await tap(new RegExp(name), 15)
}
await tap('서류 열기')
await sleep(1500)
shot('2-picker')
await pick('test-doc')
const { x1, x2, y1, y2 } = await find('1쪽', 40)
report(true, 'opens a PDF from the phone')
await sleep(500)
shot('3-opened')
await tap('추가')
await sleep(1500)
await pick('test-photo')
await find('2쪽', 40)
report(true, 'adds a photo')
sh('input swipe 250 1100 850 1100 200')
await find('1쪽', 10)
sh('input swipe 850 1100 250 1100 200')
await find('2쪽', 10)
report(true, 'swiping turns the pages both ways')

await tap('가리기')
await tap('자동으로 찾기')
await tap('모든 페이지에서 찾아 가리기')
const message = (await find(/가렸습니다|찾지 못했습니다|읽지 못했습니다/, 150)).text
report(/^6곳/.test(message), 'reads both pages offline and masks six numbers', message)
await sleep(500)
shot('4-masked')

// The phone number on the first page, by position on the sheet.
const sheetOf = async () => find('1쪽')
await tap('완료')
await tap('페이지')
await tap('1쪽 보기')
await tap('가리기')
await tap('흰색')
const s = await sheetOf()
const at = (u, v) => `${Math.round(s.x1 + (s.x2 - s.x1) * u)} ${Math.round(s.y1 + (s.y2 - s.y1) * v)}`
sh(`input swipe ${at(0.19, 0.436)} ${at(0.41, 0.436)} 500`)
await sleep(1500)
shot('5-rubbed')

sh('input keyevent 4')
await sleep(600)
await find('추가')
report(true, 'back leaves masking and keeps the work')
sh('input keyevent 4')
await find('작업 지우고 나가기')
shot('6-back')
sh('input keyevent 4')
await sleep(500)

// Text with the real on-screen keyboard, then a signature.
await tap('텍스트')
await sleep(2500)
shot('10-keyboard')
const keyboard = /mInputShown=true/.test(sh('dumpsys input_method | grep mInputShown'))
const put = await find('페이지에 넣기')
const frame = sh('dumpsys window InputMethod | grep -E "touchable region|mGivenTouchableRegion|Frames|frame=" | head -5')
report(keyboard, 'the keyboard opens by itself')
sh('input text "Approved%s2026"')
await sleep(800)
shot('11-typed')
await tap('페이지에 넣기')
await find('고치기')
report(put.y < 1300, 'the button stays above the keyboard', `button at ${Math.round(put.y)} of 2400`)
await sleep(600)
const typed = await find('Approved 2026')
sh(`input swipe ${Math.round(typed.x)} ${Math.round(typed.y)} ${Math.round(typed.x)} ${Math.round(typed.y + 320)} 600`)
await sleep(700)
const lower = await find('Approved 2026')
report(Math.abs(lower.y - typed.y - 320) < 30, 'typed text moves with the finger', Math.round(lower.y - typed.y))
sh('input keyevent 4')
await find('추가')
report(true, 'back only ends the selection')
await tap('서명')
await sleep(800)
const pad = await find(/서명 그리는 곳|여기에 손가락으로/)
for (const [a, b, c, d] of [[-220, 60, -120, -90], [-120, -90, -20, 70], [-20, 70, 90, -80], [-200, 100, 220, 90]]) sh(`input swipe ${Math.round(pad.x + a)} ${Math.round(pad.y + b)} ${Math.round(pad.x + c)} ${Math.round(pad.y + d)} 250`)
await sleep(500)
await tap(/휴대폰에 보관/)
shot('12-sign')
await tap('페이지에 넣기')
const mark = await find('서명', 10)
sh(`input swipe ${Math.round(mark.x)} ${Math.round(mark.y)} ${Math.round(mark.x + 200)} ${Math.round(mark.y + 480)} 600`)
await sleep(800)
shot('13-signed')
await tap('완료')
await tap('서명')
await find('보관한 서명 넣기')
report(true, 'the signature is kept on the phone for next time')
await tap('보관한 서명 지우기')
await sleep(500)
report(!nodes().some((n) => n.text === '보관한 서명 넣기'), 'the kept signature can be removed')
await tap('닫기')

await tap('저장')
await tap('2MB 이하')
await tap(/PDF로 만들기/)
await find('PDF를 만들었습니다', 90)
shot('7-made')
await tap('보내기')
await sleep(2500)
shot('8-share')
const chooser = nodes()
report(chooser.some((n) => n.pkg && n.pkg !== APP) && !chooser.some((n) => n.text.includes('보내지 못했습니다')), 'opens the phone\'s share screen', chooser.map((n) => n.text).filter(Boolean).slice(0, 6).join(' / '))
sh('input keyevent 4')
await sleep(1000)
await tap('휴대폰에 저장')
await sleep(1500)
shot('9-save')
await tap(/^(SAVE|Save|저장)$/)
await sleep(4000)
const name = sh('ls /sdcard/Download/').split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.pdf'))
report(name.length === 2, 'saves through the phone\'s file screen', name.join(', '))
const saved = sh(`ls -t /sdcard/Download/*.pdf | head -1`).trim()
const bytes = adb('exec-out', `cat "${saved}"`)
writeFileSync(join(shots, 'result.pdf'), bytes)
const doc = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
let text = ''
for (let i = 1; i <= doc.numPages; i += 1) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join('')
report(saved.includes('/') && !saved.endsWith('test-doc.pdf') && doc.numPages === 2 && !/1234567|2345678|3456789|010-1234/.test(text), 'the saved PDF has both pages and no masked text', `${saved} ${Math.round(bytes.length / 1024)}KB`)
const log = sh(`logcat -d --pid=$(pidof ${APP}); logcat -d -b crash | grep -A3 ${APP} || true`)
const crash = log.split('\n').filter((l) => /FATAL EXCEPTION|chromium.*Uncaught|Refused to|net::ERR|Capacitor.*(Error|error)/.test(l))
report(crash.length === 0, 'no crash or script error', crash.slice(0, 5).join(' | '))
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
