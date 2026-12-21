import { spawn } from 'child_process'
import { BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import mammoth from 'mammoth'
import { tmpdir } from 'os'
import { extname, join } from 'path'
import { pathToFileURL } from 'url'

export const MAX_WORD_INPUT_BYTES = 50 * 1024 * 1024
const CONVERT_TIMEOUT_MS = 45_000

const LEGACY_DOC_ERROR =
  '구형 .doc 파일은 Microsoft Word가 설치된 PC에서만 열 수 있습니다. Word에서 .docx로 저장한 뒤 열어 주세요.'

export type WordConvertTier = 'word' | 'libreoffice' | 'chromium'

export interface WordConvertOptions {
  forceTier?: WordConvertTier
}

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  const out = new ArrayBuffer(buf.byteLength)
  new Uint8Array(out).set(buf)
  return out
}

function isPdfBuffer(buf: Buffer): boolean {
  return buf.byteLength >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-'
}

function killProcessTree(pid: number | undefined): void {
  if (!pid) return
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      killer.unref()
    } catch {
      /* ignore */
    }
  } else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* ignore */
    }
  }
}

function runCommand(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false

    const child = spawn(command, args, {
      windowsHide: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const done = (code: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    }

    const timer = setTimeout(() => {
      timedOut = true
      killProcessTree(child.pid)
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      done(null)
    }, timeoutMs)

    child.stdout.on('data', (chunk: Buffer | string) => {
      if (stdout.length < 16_384) stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (stderr.length < 16_384) stderr += chunk.toString()
    })
    child.on('error', () => done(-1))
    child.on('close', (code) => done(code))
  })
}

const WORD_COM_SCRIPT = `$ErrorActionPreference = 'Stop'
$inPath = $env:DOCUEDIT_WORD_IN
$outPath = $env:DOCUEDIT_WORD_OUT
$beforePids = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$word = $null
$doc = $null
$docs = $null
try {
  $word = New-Object -ComObject Word.Application
} catch {
  Write-Output 'NO_WORD'
  exit 2
}
$spawnedPids = @(Get-Process -Name WINWORD -ErrorAction SilentlyContinue | Where-Object { $beforePids -notcontains $_.Id } | Select-Object -ExpandProperty Id)
try {
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $word.ScreenUpdating = $false
  $docs = $word.Documents
  $doc = $docs.Open($inPath, $false, $true, $false)
  $doc.ExportAsFixedFormat($outPath, 17)
  Write-Output 'OK'
} finally {
  $noSave = 0
  if ($doc -ne $null) {
    try { $doc.Close([ref]$noSave) } catch { try { $doc.Close(0) } catch {} }
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc) } catch {}
    $doc = $null
  }
  if ($docs -ne $null) {
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($docs) } catch {}
    $docs = $null
  }
  if ($word -ne $null) {
    try { $word.Quit([ref]$noSave) } catch { try { $word.Quit() } catch {} }
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($word) } catch {}
    $word = $null
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
  if ($spawnedPids.Count -gt 0) {
    for ($i = 0; $i -lt 15; $i++) {
      $alive = @(Get-Process -Id $spawnedPids -ErrorAction SilentlyContinue)
      if ($alive.Count -eq 0) { break }
      Start-Sleep -Milliseconds 100
    }
    foreach ($pidToStop in $spawnedPids) {
      try { Stop-Process -Id $pidToStop -Force -ErrorAction SilentlyContinue } catch {}
    }
  }
}
`

async function tryMsWord(dir: string, inPath: string, outPath: string): Promise<Buffer | null> {
  if (process.platform !== 'win32') return null
  const ps1Path = join(dir, 'convert-word.ps1')
  await writeFile(ps1Path, WORD_COM_SCRIPT, 'utf8')
  const res = await runCommand(
    'powershell.exe',
    ['-NoProfile', '-STA', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1Path],
    {
      ...process.env,
      DOCUEDIT_WORD_IN: inPath,
      DOCUEDIT_WORD_OUT: outPath
    },
    CONVERT_TIMEOUT_MS
  )
  if (res.timedOut || res.code !== 0 || !existsSync(outPath)) return null
  const pdf = await readFile(outPath)
  return isPdfBuffer(pdf) ? pdf : null
}

function findLibreOfficePath(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
          'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
        ]
      : ['/usr/bin/soffice', '/usr/local/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice']
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

async function tryLibreOffice(dir: string, inPath: string): Promise<Buffer | null> {
  const soffice = findLibreOfficePath()
  if (!soffice) return null
  const profileDir = join(dir, 'lo-profile')
  const profileUrl = pathToFileURL(profileDir).href
  const res = await runCommand(
    soffice,
    [
      '--headless',
      '--nologo',
      '--nodefault',
      '--nofirststartwizard',
      `-env:UserInstallation=${profileUrl}`,
      '--convert-to',
      'pdf',
      '--outdir',
      dir,
      inPath
    ],
    process.env,
    CONVERT_TIMEOUT_MS
  )
  const expectedPdf = join(dir, 'input.pdf')
  if (res.timedOut || res.code !== 0 || !existsSync(expectedPdf)) return null
  const pdf = await readFile(expectedPdf)
  return isPdfBuffer(pdf) ? pdf : null
}

function escapeTitle(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function buildDocxPrintHtml(bodyHtml: string, title: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: file:; style-src 'unsafe-inline'; font-src 'self' data:;" />
<title>${escapeTitle(title)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #111827;
    font-family: 'Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', sans-serif;
    font-size: 10.5pt;
    line-height: 1.55;
    word-break: keep-all;
    overflow-wrap: break-word;
  }
  h1, h2, h3, h4, h5, h6 {
    margin: 0.8em 0 0.4em;
    line-height: 1.3;
    page-break-after: avoid;
    break-after: avoid;
  }
  h1 { font-size: 18pt; }
  h2 { font-size: 14.5pt; }
  h3 { font-size: 12.5pt; }
  p { margin: 0 0 0.55em; }
  ul, ol { margin: 0 0 0.6em; padding-left: 1.6em; }
  li { margin: 0.2em 0; }
  table {
    border-collapse: collapse;
    width: 100%;
    margin: 0.7em 0;
    font-size: 9.5pt;
  }
  th, td {
    border: 1px solid #94a3b8;
    padding: 5px 8px;
    vertical-align: top;
    text-align: left;
  }
  th {
    background: #f1f5f9;
    font-weight: 700;
  }
  img {
    max-width: 100%;
    height: auto;
    display: block;
    margin: 0.5em 0;
  }
  blockquote {
    margin: 0.6em 0;
    padding: 0.4em 0.9em;
    border-left: 3px solid #cbd5e1;
    color: #334155;
  }
  pre, code {
    font-family: 'Consolas', 'D2Coding', monospace;
    font-size: 9pt;
  }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`
}

export async function convertDocxWithChromium(
  bytes: Uint8Array,
  fileName: string,
  dir: string
): Promise<Buffer> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const result = await mammoth.convertToHtml({ buffer })
  const htmlPath = join(dir, 'document.html')
  await writeFile(htmlPath, buildDocxPrintHtml(result.value || '<p></p>', fileName || 'Word 문서'), 'utf8')

  let win: BrowserWindow | null = null
  try {
    win = new BrowserWindow({
      show: false,
      width: 794,
      height: 1123,
      backgroundColor: '#ffffff',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())

    await win.loadFile(htmlPath)
    await win.webContents.executeJavaScript(
      'Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => undefined)))'
    )
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }
    })
    if (!isPdfBuffer(pdf)) {
      throw new Error('Word 문서를 PDF로 렌더링하지 못했습니다.')
    }
    return pdf
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
}

export async function convertWordToPdf(
  bytes: Uint8Array,
  fileName: string,
  opts?: WordConvertOptions
): Promise<ArrayBuffer> {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Word 파일이 비어 있습니다.')
  }
  if (bytes.byteLength > MAX_WORD_INPUT_BYTES) {
    throw new Error('Word 파일은 최대 50MB까지 열 수 있습니다.')
  }

  const ext = extname(fileName || '').toLowerCase()
  const isLegacyDoc = ext === '.doc'
  const dir = await mkdtemp(join(tmpdir(), 'docuedit-word-'))
  const inPath = join(dir, isLegacyDoc ? 'input.doc' : 'input.docx')
  const outPath = join(dir, 'output.pdf')

  try {
    await writeFile(inPath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))

    const forced = opts?.forceTier
    if (!forced || forced === 'word') {
      const pdf = await tryMsWord(dir, inPath, outPath)
      if (pdf) return toArrayBuffer(pdf)
      if (forced === 'word') throw new Error('Microsoft Word 변환에 실패했습니다.')
    }

    if (!forced || forced === 'libreoffice') {
      const pdf = await tryLibreOffice(dir, inPath)
      if (pdf) return toArrayBuffer(pdf)
      if (forced === 'libreoffice') throw new Error('LibreOffice 변환에 실패했습니다.')
    }

    if (isLegacyDoc) {
      throw new Error(LEGACY_DOC_ERROR)
    }

    const fallbackPdf = await convertDocxWithChromium(bytes, fileName, dir)
    return toArrayBuffer(fallbackPdf)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
