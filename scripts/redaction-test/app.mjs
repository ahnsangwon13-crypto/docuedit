// End-to-end check in the built app: open a PDF, auto-mask, save over it, look for the number in the file.
// Run after `npm run build`: node scripts/redaction-test/app.mjs [screenshot dir]
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { connect, sleep } from '../fontmatch-test/cdp.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const dir = join(tmpdir(), 'docuedit-redaction-app')
const shots = process.argv[2] ?? dir
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

// Invented people and numbers.
const row = (a, b, c) => `<tr><th>${a}</th><td>${b}</td><td>${c}</td></tr>`
writeFileSync(
  join(dir, 'sample.html'),
  `<!doctype html><meta charset="utf-8"><style>@page{size:A4;margin:22mm}body{font:15px/1.9 "Malgun Gothic"}h1{text-align:center;letter-spacing:.5em;margin:0 0 28px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border:1px solid #889;padding:9px 12px;text-align:left}th{background:#eef2f8;width:22%}.f{margin-top:40px;text-align:center}</style>
  <h1>세대원 확인서</h1><p>아래와 같이 세대 구성을 확인합니다. (예시 문서)</p>
  <table><tr><th>관계</th><th>성명</th><th>주민등록번호</th></tr>${row('본인', '홍길동', '850315-1234567')}${row('배우자', '김예시', '870922-2345678')}${row('자녀', '홍보기', '150704-3456789')}</table>
  <p>주소: 서울특별시 중구 세종대로 110</p><p>연락처: 010-1234-5678</p><p>제출 목적: 임대차 계약 서류 제출</p><p class="f">2026년 12월 28일</p>`
)
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const original = join(dir, 'original.pdf')
spawnSync(edge, ['--headless', '--disable-gpu', '--no-pdf-header-footer', `--user-data-dir=${join(dir, 'edge')}`, `--print-to-pdf=${original}`, pathToFileURL(join(dir, 'sample.html')).href], { timeout: 60_000 })
const work = join(dir, '세대원확인서.pdf')
copyFileSync(original, work)

const textOf = async (file) => {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise
  let text = ''
  for (let i = 1; i <= doc.numPages; i += 1) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join('')
  return text.replace(/\s/g, '')
}
const SECRETS = ['1234567', '2345678', '3456789']
const before = await textOf(original)
if (!SECRETS.every((s) => before.includes(s))) throw new Error('sample has no text layer')

const env = { ...process.env, DOCUEDIT_USER_DATA: join(dir, 'profile') }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(createRequire(import.meta.url)('electron'), [root, '--remote-debugging-port=9377', work], { env, stdio: 'ignore' })
try {
  const app = await connect(9377)
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false })
  const press = (text) =>
    app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b.length) return false; b[0].click(); return true })()`)
  const until = async (what, expr) => {
    for (let i = 0; i < 80; i += 1) {
      if (await app.evaluate(`Boolean(document.body) && (${expr})`)) return
      await sleep(250)
    }
    await app.screenshot(join(dir, 'stuck.png'))
    throw new Error(`timed out: ${what} (see ${join(dir, 'stuck.png')})`)
  }
  await until('document open', `document.body.innerText.includes('1 / 1') && !document.querySelector('.busy-mask')`)
  console.log('theme', await app.evaluate('document.documentElement.dataset.theme'))
  await sleep(800)
  await press('가리기')
  await sleep(300)
  if (!(await press('현재페이지'))) throw new Error('auto-mask button not found')
  await until('mask toast', `/3건을 가렸습니다/.test(document.body.innerText)`)
  await sleep(500)
  await app.screenshot(join(shots, 'shot-mask-light.png'))
  const stamp = statSync(work).mtimeMs
  await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 })
  for (let i = 0; i < 60 && statSync(work).mtimeMs === stamp; i += 1) await sleep(250)
  if (statSync(work).mtimeMs === stamp) throw new Error('Ctrl+S did not save')
  await sleep(800)
  const after = await textOf(work)
  const left = SECRETS.filter((s) => after.includes(s) || readFileSync(work).includes(s))
  console.log(left.length ? `FAIL leak after save: ${left}` : `PASS saved file has no masked number (${statSync(work).size} bytes)`)
  if (left.length) process.exitCode = 1

  await app.evaluate(`document.querySelector('[aria-haspopup][class*="caret"], .split-caret, .save-caret')?.click()`)
  await sleep(300)
  if (!(await app.evaluate(`document.body.innerText.includes('용량 선택')`))) {
    await app.evaluate(`(() => { const s = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '저장'); s?.nextElementSibling?.click(); s?.parentElement?.querySelectorAll('button')[1]?.click() })()`)
    await sleep(300)
  }
  await press('용량 선택')
  await sleep(700)
  await app.screenshot(join(shots, 'shot-size-light.png'))
} finally {
  child.kill()
}
process.exit(process.exitCode ?? 0)
