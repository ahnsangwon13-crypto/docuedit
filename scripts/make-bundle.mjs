// Packages the built app code (out/ + win-ocr-worker.ps1, excluding static tesseract/pdfjs assets)
// into a single gzipped binary bundle for fast in-place updates (~1.2 MB).
//
//   node scripts/make-bundle.mjs [--out path] [--version X.Y.Z]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = join(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const electronPkg = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8'))

function argValue(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

const version = argValue('--version') || pkg.version
const electronMajor = String(electronPkg.version).split('.')[0]
const outDir = join(process.env.TEMP || join(root, 'release'), 'docuedit-release')
const outFile = argValue('--out') || join(outDir, `docuedit-bundle-${version}.bin.gz`)

const entries = []

function addFile(absPath, relPath) {
  const data = readFileSync(absPath)
  entries.push({ path: relPath.replace(/\\/g, '/'), data })
}

function addDir(absDir, relPrefix, exclude = () => false) {
  if (!existsSync(absDir)) return
  for (const name of readdirSync(absDir).sort()) {
    const full = join(absDir, name)
    const rel = relPrefix ? `${relPrefix}/${name}` : name
    if (exclude(rel, name)) continue
    const info = statSync(full)
    if (info.isDirectory()) addDir(full, rel, exclude)
    else addFile(full, rel)
  }
}

// Main (everything except the fixed bootstrap loader index.js)
addDir(join(root, 'out', 'main'), 'main', (rel) => rel === 'main/index.js')
// Preload
addDir(join(root, 'out', 'preload'), 'preload')
// Renderer (HTML, assets, pdf.worker; static tesseract/cmaps/standard_fonts/wasm/iccs live in resources/)
const STATIC_RENDERER_DIRS = new Set(['tesseract', 'cmaps', 'standard_fonts', 'wasm', 'iccs'])
addDir(join(root, 'out', 'renderer'), 'renderer', (_rel, name) => STATIC_RENDERER_DIRS.has(name))
// Windows OCR PowerShell worker (optional updateable script)
const ocrWorker = join(root, 'scripts', 'win-ocr-worker.ps1')
if (existsSync(ocrWorker)) addFile(ocrWorker, 'win-ocr-worker.ps1')

const required = ['main/app.js', 'preload/index.js', 'renderer/index.html']
for (const req of required) {
  if (!entries.some((e) => e.path === req)) {
    throw new Error(`Missing required bundle entry: ${req} (did you run npm run build?)`)
  }
}

// Guard: staged bundles run outside app.asar\node_modules, so main/preload must only require electron, Node builtins, or relative chunks.
const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`), 'electron'])
for (const entry of entries) {
  if (!/^(main|preload)\/.*\.js$/.test(entry.path)) continue
  const text = entry.data.toString('utf8')
  for (const match of text.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
    const dep = match[1]
    if (dep.startsWith('./') || dep.startsWith('../') || BUILTINS.has(dep)) continue
    throw new Error(`External npm require("${dep}") in ${entry.path} will fail when loaded from a staged bundle! Bundle it in electron.vite.config.ts.`)
  }
}

const header = {
  version,
  electronMajor,
  files: entries.map((e) => ({ path: e.path, size: e.data.length }))
}
const headerBuf = Buffer.from(JSON.stringify(header), 'utf8')
const lenBuf = Buffer.alloc(4)
lenBuf.writeUInt32BE(headerBuf.length, 0)
const raw = Buffer.concat([lenBuf, headerBuf, ...entries.map((e) => e.data)])
const gz = gzipSync(raw, { level: 9 })
const sha256 = createHash('sha256').update(gz).digest('hex')

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, gz)

console.log(
  JSON.stringify({
    file: outFile,
    name: relative(dirname(outFile), outFile),
    version,
    electronMajor,
    bytes: gz.length,
    rawBytes: raw.length,
    sha256,
    fileCount: entries.length
  })
)
