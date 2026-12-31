// Verifies password-protected PDF save flow in the built Desktop Electron app:
// 1. Open AES-256 encrypted PDF -> unlock with password
// 2. Ctrl+S -> popup asks "암호를 해제하여 저장하시겠습니까?"
// 3. Choose "암호 유지" -> saved file stays password-protected
// 4. Ctrl+S again -> choose "암호 해제하여 저장" -> saved file opens without password
// 5. Ctrl+S a third time -> popup does NOT reappear
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { connect, sleep } from './fontmatch-test/cdp.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(tmpdir(), 'docuedit-pw-save-test')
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
const p = plainDoc.addPage([595, 842])
p.drawText('SECRET-DOCUMENT-BODY', { x: 72, y: 700, size: 22, font })
const encrypted = await encryptPdfBuffer(await plainDoc.save(), PW)
const work = join(dir, 'locked-doc.pdf')
writeFileSync(work, encrypted)

const canOpen = async (file, password) =>
  getDocument({ data: new Uint8Array(readFileSync(file)), password, verbosity: 0 })
    .promise.then((d) => d.destroy().then(() => true), () => false)

let failed = 0
const report = (ok, name) => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
}

const env = { ...process.env, DOCUEDIT_USER_DATA: join(dir, 'profile') }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(createRequire(import.meta.url)('electron'), [root, '--remote-debugging-port=9376', work], { env, stdio: 'ignore' })
try {
  const app = await connect(9376)
  const until = async (what, expr, sec = 25) => {
    for (let i = 0; i < sec * 5; i += 1) {
      if (await app.evaluate(`Boolean(document.body) && Boolean(${expr})`)) return
      await sleep(200)
    }
    throw new Error(`timed out: ${what}; text=${await app.evaluate('document.body?.innerText')}`)
  }
  const clickBtn = (text) =>
    app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true })()`)

  // 1. Unlock
  await until('password modal', `document.body.innerText.includes('비밀번호 필요')`)
  await app.evaluate(`(() => {
    const input = document.querySelector('input.modal-password');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(PW)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await sleep(150)
  await clickBtn('확인')
  await until('opened', `document.body.innerText.includes('1 / 1') && !document.querySelector('.busy-mask')`)
  report(true, 'opened encrypted PDF with password')

  const triggerSave = async () => {
    await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 })
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83, modifiers: 2 })
  }

  // 2. First Ctrl+S -> popup -> choose "암호 유지"
  let stamp = statSync(work).mtimeMs
  await triggerSave()
  await until('unlock confirm modal', `document.body.innerText.includes('암호를 해제하여 저장하시겠습니까?')`)
  await app.screenshot(join(dir, 'desktop-pw-modal.png'))
  report(true, 'popup shown on save for password-protected PDF')
  await clickBtn('암호 유지')
  for (let i = 0; i < 60 && statSync(work).mtimeMs === stamp; i += 1) await sleep(200)
  await until('idle after keep', `!document.querySelector('.busy-mask')`)
  report(!(await canOpen(work, undefined)) && (await canOpen(work, PW)), 'keep password saves encrypted PDF')

  // 3. Second Ctrl+S -> popup -> choose "암호 해제하여 저장"
  stamp = statSync(work).mtimeMs
  await triggerSave()
  await until('unlock confirm modal 2', `document.body.innerText.includes('암호를 해제하여 저장하시겠습니까?')`)
  await clickBtn('암호 해제하여 저장')
  for (let i = 0; i < 60 && statSync(work).mtimeMs === stamp; i += 1) await sleep(200)
  await until('idle after remove', `!document.querySelector('.busy-mask')`)
  report(await canOpen(work, undefined), 'remove password saves unlocked PDF')

  // 4. Third Ctrl+S -> saves directly WITHOUT popup!
  stamp = statSync(work).mtimeMs
  await triggerSave()
  for (let i = 0; i < 40 && statSync(work).mtimeMs === stamp; i += 1) await sleep(150)
  const popupAgain = await app.evaluate(`document.body.innerText.includes('암호를 해제하여 저장하시겠습니까?')`)
  report(!popupAgain && statSync(work).mtimeMs !== stamp, 'no repeat popup after password removed')
} finally {
  child.kill()
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
