// Verifies password-protected PDF save flow in the built mobile app:
// 1. Open AES-256 encrypted PDF -> unlock via PasswordSheet
// 2. Save -> popup asks "암호가 걸려 있는 파일입니다. 암호를 해제하여 저장하시겠습니까?"
// 3. "암호 유지" -> browser Web Crypto AES-256 re-encrypts PDF (refuses blank, opens with PW)
// 4. "암호 해제하여 저장" -> unlocked PDF opens with no password, and popup does not reappear
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { preview } from 'vite'
import { connect, sleep } from '../../scripts/fontmatch-test/cdp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const dir = join(tmpdir(), 'docuedit-mobile-pw-test')
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

await build({
  bundle: true,
  entryPoints: [join(root, 'src/main/pdfCrypto.ts')],
  outfile: join(dir, 'crypto.cjs'),
  format: 'cjs',
  platform: 'node'
})
const { encryptPdfBuffer } = createRequire(import.meta.url)(join(dir, 'crypto.cjs'))

const PW = '비밀번호123!'
const plainDoc = await PDFDocument.create()
const font = await plainDoc.embedFont(StandardFonts.Helvetica)
plainDoc.addPage([595, 842]).drawText('MOBILE-SECRET-TEXT', { x: 72, y: 700, size: 22, font })
const work = join(dir, 'mobile-locked.pdf')
writeFileSync(work, await encryptPdfBuffer(await plainDoc.save(), PW))

const canOpen = async (bytes, password) =>
  getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 })
    .promise.then((d) => d.destroy().then(() => true), () => false)

const PORT = 5173
const site = process.env.MOBILE_URL ?? `http://localhost:${PORT}/`
const server = process.env.MOBILE_URL
  ? null
  : await preview({ configFile: join(here, '..', 'vite.config.ts'), preview: { port: PORT } })
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const child = spawn(edge, ['--headless=new', '--remote-debugging-port=9383', '--no-first-run', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'de-mpw-'))}`, site], { stdio: 'ignore' })

let failed = 0
const report = (ok, name) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
}

try {
  const app = await connect(9383)
  await app.send('DOM.enable')
  await app.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  const until = async (what, expr, sec = 30) => {
    for (let i = 0; i < sec * 5; i += 1) {
      if (await app.evaluate(`Boolean(document.body) && Boolean(${expr})`)) return
      await sleep(200)
    }
    throw new Error(`timed out: ${what}; text=${await app.evaluate('document.body?.innerText')}`)
  }
  const clickBtn = (text) =>
    app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(text)}).at(-1); if (!b) return false; b.click(); return true })()`)

  await until('home', `document.body.innerText.includes('서류 열기')`)
  const { result } = await app.send('DOM.getDocument')
  const { result: node } = await app.send('DOM.querySelector', { nodeId: result.root.nodeId, selector: '[data-testid=files]' })
  await app.send('DOM.setFileInputFiles', { files: [work], nodeId: node.nodeId })

  await until('password prompt', `document.body.innerText.includes('비밀번호가 걸린 PDF입니다')`)
  await app.evaluate(`(() => {
    const input = document.querySelector('dialog input[type=password]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(PW)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await sleep(150)
  await clickBtn('열기')
  await until('opened', `document.querySelector('.count')?.textContent.includes('1 / 1') && !document.querySelector('.busy-card')`)
  report(true, 'mobile opens password-protected PDF')

  await app.evaluate(`navigator.canShare = () => true; navigator.share = async ({ files }) => { const b = new Uint8Array(await files[0].arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); window.shared = btoa(s) }`)

  // 1. Save -> popup -> Keep password (Web Crypto AES-256)
  await clickBtn('저장')
  await until('save sheet', `document.body.innerText.includes('1쪽을 PDF로 만들기')`)
  await clickBtn('1쪽을 PDF로 만들기')
  await until('unlock confirm sheet', `document.body.innerText.includes('암호를 해제하여 저장하시겠습니까?')`)
  await app.screenshot(join(dir, 'mobile-pw-sheet.png'))
  report(true, 'mobile shows unlock confirmation sheet')
  await clickBtn('암호 유지')
  await until('made encrypted', `document.body.innerText.includes('PDF를 만들었습니다') && document.body.innerText.includes('암호 유지')`)
  await app.evaluate('window.shared = null')
  await clickBtn('보내기')
  await until('shared encrypted', 'window.shared')
  const encBytes = Buffer.from(await app.evaluate('window.shared'), 'base64')
  report(!(await canOpen(encBytes, undefined)) && (await canOpen(encBytes, PW)), 'mobile keeps AES-256 password on saved PDF')
  await clickBtn('닫기')
  await sleep(200)

  // 2. Save -> popup -> Remove password
  await clickBtn('저장')
  await until('save sheet 2', `document.body.innerText.includes('1쪽을 PDF로 만들기')`)
  await clickBtn('1쪽을 PDF로 만들기')
  await until('unlock confirm sheet 2', `document.body.innerText.includes('암호를 해제하여 저장하시겠습니까?')`)
  await clickBtn('암호 해제하여 저장')
  await until('made unlocked', `document.body.innerText.includes('PDF를 만들었습니다')`)
  await app.evaluate('window.shared = null')
  await clickBtn('보내기')
  await until('shared unlocked', 'window.shared')
  const plainBytes = Buffer.from(await app.evaluate('window.shared'), 'base64')
  report(await canOpen(plainBytes, undefined), 'mobile removes password on saved PDF')
  await clickBtn('닫기')
  await sleep(200)

  // 3. Save again -> popup does NOT reappear
  await clickBtn('저장')
  await until('save sheet 3', `document.body.innerText.includes('1쪽을 PDF로 만들기')`)
  await clickBtn('1쪽을 PDF로 만들기')
  await until('made directly', `document.body.innerText.includes('PDF를 만들었습니다')`)
  report(true, 'mobile does not ask again after password removed')
} finally {
  child.kill()
  if (server) await server.close()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
