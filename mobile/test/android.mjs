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
const adb = (...args) => {
  for (let i = 0; ; i += 1) {
    try {
      return execFileSync(exe, args, { maxBuffer: 1 << 28 })
    } catch (error) {
      // A busy emulator drops single connections. An install is retried by its caller.
      if (i === 4 || args[0] === 'install' || !/closed|protocol fault|offline|not found|connection/i.test(String(error.stderr))) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4000)
    }
  }
}
const sh = (command) => adb('shell', command).toString()
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${detail}`}`)
}
const shot = (name) => writeFileSync(join(shots, `${name}.png`), adb('exec-out', 'screencap', '-p'))
const nodes = () => {
  // A busy phone sometimes kills the dump; reading the screen again is harmless.
  for (let left = 4; ; left -= 1) {
    try {
      sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1')
      break
    } catch (error) {
      if (!left) throw error
      sh('sleep 2')
    }
  }
  const xml = adb('exec-out', 'cat', '/sdcard/ui.xml').toString('utf8')
  return [...xml.matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const get = (key) => tag.match(new RegExp(` ${key}="([^"]*)"`))?.[1] ?? ''
    const [x1, y1, x2, y2] = (get('bounds').match(/\d+/g) ?? [0, 0, 0, 0]).map(Number)
    return { text: get('text') || get('content-desc'), pkg: get('package'), cls: get('class'), x1, y1, x2, y2, x: (x1 + x2) / 2, y: (y1 + y2) / 2 }
  })
}
const find = async (what, seconds = 60) => {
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
/** Where each tool of the edit menu is, as shares of the screen. The emulator can leave a just opened menu out of its
    screen contents for good, although it is drawn, so the tools are tapped by place. */
const TOOLS = { 가리기: 0.16, 텍스트: 0.387, 서명: 0.613, 보정: 0.84 }
const pickTool = async (name) => {
  const edit = await find('편집')
  await tapAt(edit.x, edit.y)
  const [w, h] = sh('wm size').match(/(\d+)x(\d+)/).slice(1).map(Number)
  await tapAt(w * TOOLS[name], edit.y - h * 0.098)
}

for (let left = 4; ; left -= 1) {
  try {
    adb('install', '-r', apk)
    break
  } catch (error) {
    if (!left) throw error
    await sleep(10_000)
  }
}
sh(`pm clear ${APP}; rm -rf /sdcard/Download/*`)
adb('push', pdf, '/sdcard/Download/test-doc.pdf')
adb('push', photo, '/sdcard/Download/test-photo.jpg')
for (const f of ['test-doc.pdf', 'test-photo.jpg']) sh(`content call --uri content://media --method scan_file --arg /sdcard/Download/${f}`)
sh('logcat -c')
sh(`am start -W -n ${APP}/.MainActivity`)
await find('서류 열기', 40)
report(!nodes().some((n) => n.text.includes('휴대폰 안에서만 처리합니다')), 'start screen omits the privacy subtitle')
shot('1-home')
report(!/android\.permission\.INTERNET/.test(sh(`dumpsys package ${APP} | grep permission`)), 'the app has no internet permission')

const pick = async (name) => {
  // The exact name: beside it is a preview button that opens another app.
  const file = new RegExp(`^${name}\\.\\w+$`)
  const seen = await find(new RegExp(`${file.source}|^Files$|^파일$|^Browse$|^찾아보기$`), 15)
  if (!file.test(seen.text)) await tapAt(seen.x, seen.y)
  await tap(file, 15)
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
await find('1쪽', 60)
sh('input swipe 850 1100 250 1100 200')
await find('2쪽', 60)
report(true, 'swiping turns the pages both ways')

// Correcting the photo: offered, corners by finger, back one step at a time, undo, and again from the toolbar.
// The phone can list new parts of the screen late.
await find(/종이만 반듯하게/, 45)
shot('20-offer')
await tap('보정하기')
await find(/찾은 종이입니다/, 40)
await sleep(500)
shot('21-corners')
const corner = await find('왼쪽 위 모서리')
sh(`input swipe ${Math.round(corner.x)} ${Math.round(corner.y)} ${Math.round(corner.x + 120)} ${Math.round(corner.y + 150)} 700`)
await sleep(500)
const dragged = await find('왼쪽 위 모서리')
report(Math.abs(dragged.x - corner.x - 120) < 25 && Math.abs(dragged.y - corner.y - 150) < 25, 'a corner follows the finger', `${Math.round(dragged.x - corner.x)}, ${Math.round(dragged.y - corner.y)}`)
await tap('찾은 종이로')
await tap('다음')
await find('보정 후', 60)
await sleep(500)
shot('22-look')
sh('input keyevent 4')
await find('종이 모서리 맞추기', 60)
sh('input keyevent 4')
await find('추가', 60)
report(true, 'back leaves the correction one step at a time')
await tap('편집')
shot('21b-edit-menu')
sh('input keyevent 4')
await sleep(500)
shot('21c-menu-closed')
report(nodes().some((n) => n.text === '편집') && !nodes().some((n) => n.text === '작업 지우고 나가기'), 'back closes the edit menu without leaving the document')
await pickTool('보정')
await find(/찾은 종이입니다/, 40)
await tap('다음')
await find('보정 후', 60)
const began = Date.now()
await tap('적용')
const straight = (n) => (n.x2 - n.x1) / (n.y2 - n.y1)
let flat = await find('2쪽', 90)
// The picture is replaced a moment after the button; the screen contents can still describe the old one.
for (let i = 0; i < 25 && Math.abs(straight(flat) - 1191 / 1684) >= 0.01; i += 1) {
  await sleep(1000)
  flat = await find('2쪽')
}
shot('23-corrected')
report(Math.abs((flat.x2 - flat.x1) / (flat.y2 - flat.y1) - 1191 / 1684) < 0.01, 'the corrected photo is an A4 page', `${straight(flat).toFixed(3)} ${((Date.now() - began) / 1000).toFixed(1)}s`)
await tap('되돌리기')
await sleep(500)
const slanted = await find('2쪽')
report(Math.abs((slanted.x2 - slanted.x1) / (slanted.y2 - slanted.y1) - 2680 / 3668) < 0.01, 'one undo brings the photo back')
await pickTool('보정')
await find(/찾은 종이입니다/, 40)
await tap('다음')
await find('보정 후', 60)
await tap('적용')
await find('2쪽', 90)
await sleep(4500)

await pickTool('가리기')
await tap('자동으로 찾기')
await tap('모든 페이지에서 찾아 가리기')
// The message is gone after four seconds, which a slow phone can miss; the masked numbers stay.
const message = await find(/가렸습니다|찾지 못했습니다|읽지 못했습니다/, 60).then((n) => n.text, () => '')
if (message) report(/^6곳/.test(message), 'reads both pages offline and masks six numbers', message)
else console.log('NOTE  the message was missed; the saved PDF is checked for masked places below')
await sleep(500)
shot('4-masked')

// The phone number on the first page, by position on the sheet.
const sheetOf = async () => find('1쪽')
await tap('완료')
await tap('페이지')
await tap('1쪽 보기')
await pickTool('가리기')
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
await pickTool('텍스트')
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
await pickTool('서명')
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
await pickTool('서명')
await find('보관한 서명 넣기')
report(true, 'the signature is kept on the phone for next time')
await tap('보관한 서명 지우기')
await sleep(500)
report(!nodes().some((n) => n.text === '보관한 서명 넣기'), 'the kept signature can be removed')
await tap('닫기')

// Any colour, mixed by finger inside the app, on text that is already on the page.
await tap('Approved 2026')
await tap('색')
await tap('다른 색 직접 고르기')
const codeNow = async () => (await find(/^#[0-9a-f]{6}$/)).text
const firstColor = await codeNow()
const bar = await find('색상')
const seek = nodes().filter((n) => n.cls.endsWith('SeekBar')).sort((a, b) => a.y - b.y)
report(seek.length === 3, 'the colour sliders are there', seek.length)
sh(`input swipe ${Math.round(seek[0].x1 + 60)} ${Math.round(seek[0].y)} ${Math.round(seek[0].x1 + (seek[0].x2 - seek[0].x1) * 0.8)} ${Math.round(seek[0].y)} 500`)
await sleep(700)
const mixedColor = await codeNow()
report(mixedColor !== firstColor, 'dragging a slider mixes a colour', `${firstColor} -> ${mixedColor}`)
shot('14-custom')
await tap('이 색으로 바꾸기')
await tap('완료')
await tapAt(mark.x + 200, mark.y + 480)
await tap('색')
await tap('빨강')
await sleep(600)
shot('15-colours')
await tap('완료')

await tap('저장')
await tap('2MB 이하')
await tap(/PDF로 만들기/)
await find('PDF를 만들었습니다', 90)
const summary = nodes().map((n) => n.text).join(' ')
report(/가린 곳 7곳/.test(summary), 'six numbers found by itself and one by hand are masked', summary.match(/가린 곳 \d+곳/)?.[0] ?? 'none')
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
writeFileSync(join(shots, 'colour.txt'), mixedColor)
const log = sh(`logcat -d --pid=$(pidof ${APP}); logcat -d -b crash | grep -A3 ${APP} || true`)
const crash = log.split('\n').filter((l) => /FATAL EXCEPTION|chromium.*Uncaught|Refused to|net::ERR|Capacitor.*(Error|error)/.test(l))
report(crash.length === 0, 'no crash or script error', crash.slice(0, 5).join(' | '))
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
