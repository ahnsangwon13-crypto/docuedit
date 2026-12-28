// Redaction leak test: node scripts/redaction-test/run.mjs
// Saves masked documents with the app's own code, then looks for the hidden values inside the files.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { decodePDFRawStream, PDFDocument, PDFRawStream } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const dir = join(tmpdir(), 'docuedit-redaction-test')
const out = join(dir, 'out')
rmSync(dir, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const common = { bundle: true, logLevel: 'error', absWorkingDir: root }
await build({ ...common, entryPoints: [join(here, 'renderer.ts')], outfile: join(dir, 'renderer.js'), format: 'iife', platform: 'browser', define: { 'import.meta.url': '"file:///x"' } })
await build({ ...common, entryPoints: [join(root, 'src/main/pdfCrypto.ts')], outfile: join(dir, 'crypto.cjs'), format: 'cjs', platform: 'node' })
writeFileSync(join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><script src="renderer.js"></script>')
writeFileSync(
  join(dir, 'main.cjs'),
  `const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.setPath('userData', path.join(__dirname, 'profile'))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: false } })
  try {
    await win.loadFile(path.join(__dirname, 'index.html'))
    const checks = await win.webContents.executeJavaScript(\`(async () => {
      const { encryptPdfBuffer } = require(\${JSON.stringify(path.join(__dirname, 'crypto.cjs'))})
      window.api = { encryptPdf: async (d, p) => { const b = await encryptPdfBuffer(new Uint8Array(d), p); return b.slice().buffer } }
      const { files, checks } = await runAll()
      for (const [n, d] of Object.entries(files)) require('fs').writeFileSync(\${JSON.stringify(path.join(__dirname, 'out'))} + '/' + n + (n.startsWith('docx') ? '.docx' : '.pdf'), Buffer.from(d))
      return checks
    })()\`)
    fs.writeFileSync(path.join(__dirname, 'checks.json'), JSON.stringify(checks))
    app.exit(0)
  } catch (e) { console.error(e); app.exit(1) }
})`
)
const electron = createRequire(import.meta.url)('electron')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = spawnSync(electron, [join(dir, 'main.cjs')], { stdio: 'inherit', env, timeout: 180_000 })
if (run.status !== 0) throw new Error(`export run failed (${run.status})`)

const SECRETS = ['950718', '1110117', 'SECRET-IN-FORM', 'SECRET-IN-FIELD']

/** Every object in the file, streams unpacked and hex strings decoded, whether or not a page shows it. */
async function rawText(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  let text = ''
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    text += obj.toString() + '\n'
    if (obj instanceof PDFRawStream) {
      try {
        text += Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1') + '\n'
      } catch {
        /* image data */
      }
    }
  }
  return text + text.replace(/<([0-9A-Fa-f\s]+)>/g, (_, h) => Buffer.from(h.replace(/\s/g, ''), 'hex').toString('latin1'))
}

async function shownText(bytes, password) {
  const doc = await getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise
  let text = ''
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i)
    text += (await page.getTextContent()).items.map((item) => item.str).join(' ') + '\n'
    text += JSON.stringify(await page.getAnnotations())
  }
  await doc.destroy()
  return text
}

let failed = 0
const report = (ok, name, detail = '') => {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

for (const file of readdirSync(out).sort()) {
  const bytes = readFileSync(join(out, file))
  if (file.endsWith('.docx')) {
    const zip = await JSZip.loadAsync(bytes)
    const xml = (await Promise.all(Object.values(zip.files).filter((f) => /\.xml$/.test(f.name)).map((f) => f.async('string')))).join('')
    report(!xml.includes('1110117') && xml.includes('홍길동'), file)
    continue
  }
  if (file === 'masked-password.pdf') {
    const latin = bytes.toString('latin1')
    report(/\/V 5\b/.test(latin) && /\/R 6\b/.test(latin) && latin.includes('AESV3'), `${file}: AES-256`)
    const refuses = async (password) => getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise.then(() => false, (e) => e.name === 'PasswordException')
    report(await refuses(undefined), `${file}: refuses to open without password`)
    report(await refuses('wrong'), `${file}: refuses wrong password`)
    const text = await shownText(bytes, '비밀번호Aa1!').catch((e) => `ERR ${e.message}`)
    report(text.includes('PUBLIC-PAGE-ONE'), `${file}: opens with password`, text.startsWith('ERR') ? text : '')
    const found = SECRETS.filter((s) => text.includes(s))
    report(found.length === 0, `${file}: no hidden value`, found.join(', '))
    continue
  }
  const text = (await rawText(bytes)) + (await shownText(bytes))
  const found = SECRETS.filter((s) => text.includes(s))
  if (file === 'control-source.pdf' || file === 'control-untouched.pdf') {
    report(found.length === SECRETS.length, `${file}: checker sees all values when nothing is hidden`, found.join(', '))
  } else {
    report(found.length === 0, file, found.length ? `LEAK: ${found.join(', ')}` : '')
  }
  if (/with-|signed|edited|extracted|split-1/.test(file)) report(text.includes('PUBLIC-PAGE-ONE'), `${file}: public page keeps real text`)
}
for (const [name, ok] of Object.entries(JSON.parse(readFileSync(join(dir, 'checks.json'), 'utf8')))) report(ok, name)
console.log(failed ? `\n${failed} failed` : '\nall passed')
process.exit(failed ? 1 : 0)
