import { spawn } from 'child_process'
import { BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import JSZip from 'jszip'
import { tmpdir } from 'os'
import { extname, join, posix } from 'path'
import { pathToFileURL } from 'url'
import { convertWordToPdf } from './word'

export const MAX_OFFICE_INPUT_BYTES = 50 * 1024 * 1024
const OFFICE_TIMEOUT_MS = 45_000
const HWP_TIMEOUT_MS = 35_000

const LEGACY_HWP_ERROR =
  '구형 .hwp 파일은 한컴오피스가 설치된 PC에서만 열 수 있습니다. 한컴오피스에서 .hwpx 또는 PDF로 저장한 뒤 열어 주세요.'
const LEGACY_XLS_ERROR =
  '구형 .xls 파일은 Microsoft Excel 또는 LibreOffice가 설치된 PC에서만 열 수 있습니다. Excel에서 .xlsx 또는 PDF로 저장한 뒤 열어 주세요.'
const LEGACY_PPT_ERROR =
  '구형 .ppt 파일은 Microsoft PowerPoint 또는 LibreOffice가 설치된 PC에서만 열 수 있습니다. PowerPoint에서 .pptx 또는 PDF로 저장한 뒤 열어 주세요.'

const SUPPORTED_IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp'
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

const EXCEL_COM_SCRIPT = `$ErrorActionPreference = 'Stop'
$inPath = $env:DOCUEDIT_OFFICE_IN
$outPath = $env:DOCUEDIT_OFFICE_OUT
$beforePids = @(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$excel = $null
$wbs = $null
$wb = $null
try {
  $excel = New-Object -ComObject Excel.Application
} catch {
  Write-Output 'NO_EXCEL'
  exit 2
}
$spawnedPids = @(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | Where-Object { $beforePids -notcontains $_.Id } | Select-Object -ExpandProperty Id)
try {
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.ScreenUpdating = $false
  try { $excel.AskToUpdateLinks = $false } catch {}
  $wbs = $excel.Workbooks
  $wb = $wbs.Open($inPath, 0, $true)
  foreach ($sheet in $wb.Worksheets) {
    try {
      $ps = $sheet.PageSetup
      $ps.Zoom = $false
      $ps.FitToPagesWide = 1
      $ps.FitToPagesTall = $false
      try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($ps) } catch {}
    } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($sheet) } catch {}
  }
  $wb.ExportAsFixedFormat(0, $outPath)
  Write-Output 'OK'
} finally {
  if ($wb -ne $null) {
    try { $wb.Close($false) } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($wb) } catch {}
    $wb = $null
  }
  if ($wbs -ne $null) {
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($wbs) } catch {}
    $wbs = $null
  }
  if ($excel -ne $null) {
    try { $excel.Quit() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel) } catch {}
    $excel = $null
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

const PPT_COM_SCRIPT = `$ErrorActionPreference = 'Stop'
$inPath = $env:DOCUEDIT_OFFICE_IN
$outPath = $env:DOCUEDIT_OFFICE_OUT
$beforePids = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$ppt = $null
$presentations = $null
$pres = $null
try {
  $ppt = New-Object -ComObject PowerPoint.Application
} catch {
  Write-Output 'NO_PPT'
  exit 2
}
$spawnedPids = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | Where-Object { $beforePids -notcontains $_.Id } | Select-Object -ExpandProperty Id)
try {
  $presentations = $ppt.Presentations
  $pres = $presentations.Open($inPath, $true, $false, $false)
  $pres.SaveAs($outPath, 32)
  Write-Output 'OK'
} finally {
  if ($pres -ne $null) {
    try { $pres.Close() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($pres) } catch {}
    $pres = $null
  }
  if ($presentations -ne $null) {
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($presentations) } catch {}
    $presentations = $null
  }
  if ($ppt -ne $null) {
    try { $ppt.Quit() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($ppt) } catch {}
    $ppt = $null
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

const HWP_COM_SCRIPT = `$ErrorActionPreference = 'Stop'
$inPath = $env:DOCUEDIT_OFFICE_IN
$outPath = $env:DOCUEDIT_OFFICE_OUT
$beforePids = @(Get-Process -Name Hwp -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$hwp = $null
try {
  $hwp = New-Object -ComObject HWPFrame.HwpObject
} catch {
  Write-Output 'NO_HWP'
  exit 2
}
$spawnedPids = @(Get-Process -Name Hwp -ErrorAction SilentlyContinue | Where-Object { $beforePids -notcontains $_.Id } | Select-Object -ExpandProperty Id)
try {
  try { [void]$hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule') } catch {}
  $opened = $hwp.Open($inPath)
  if (-not $opened) {
    throw 'HWP_OPEN_FAILED'
  }
  $saved = $hwp.SaveAs($outPath, 'PDF')
  if (-not $saved) {
    throw 'HWP_SAVE_FAILED'
  }
  Write-Output 'OK'
} finally {
  if ($hwp -ne $null) {
    try { [void]$hwp.Clear(1) } catch {}
    try { $hwp.Quit() } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($hwp) } catch {}
    $hwp = $null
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

async function tryPowerShellCom(
  dir: string,
  scriptName: string,
  scriptContent: string,
  inPath: string,
  outPath: string,
  timeoutMs: number
): Promise<Buffer | null> {
  if (process.platform !== 'win32') return null
  const ps1Path = join(dir, scriptName)
  await writeFile(ps1Path, scriptContent, 'utf8')
  const res = await runCommand(
    'powershell.exe',
    ['-NoProfile', '-STA', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1Path],
    {
      ...process.env,
      DOCUEDIT_OFFICE_IN: inPath,
      DOCUEDIT_OFFICE_OUT: outPath
    },
    timeoutMs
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
    OFFICE_TIMEOUT_MS
  )
  const expectedPdf = join(dir, 'input.pdf')
  if (res.timedOut || res.code !== 0 || !existsSync(expectedPdf)) return null
  const pdf = await readFile(expectedPdf)
  return isPdfBuffer(pdf) ? pdf : null
}

// ---------------------------------------------------------------------------
// Lightweight, safe XML tree parser for Tier 3 OOXML / HWPX fallbacks
// ---------------------------------------------------------------------------

interface XmlNode {
  tag: string
  localName: string
  attrs: Record<string, string>
  children: Array<XmlNode | string>
}

function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    if (entity === 'amp') return '&'
    if (entity === 'lt') return '<'
    if (entity === 'gt') return '>'
    if (entity === 'quot') return '"'
    if (entity === 'apos') return "'"
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return ''
  })
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function parseXmlAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    const key = match[1]
    const val = decodeXmlEntities(match[2] ?? match[3] ?? '')
    attrs[key] = val
    const colon = key.indexOf(':')
    if (colon >= 0) {
      const local = key.slice(colon + 1)
      if (!(local in attrs)) attrs[local] = val
    }
  }
  return attrs
}

function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', localName: '#root', attrs: {}, children: [] }
  const stack: XmlNode[] = [root]
  const len = xml.length
  let pos = 0

  while (pos < len) {
    const lt = xml.indexOf('<', pos)
    if (lt < 0) {
      if (pos < len) {
        stack[stack.length - 1].children.push(decodeXmlEntities(xml.slice(pos)))
      }
      break
    }

    if (lt > pos) {
      stack[stack.length - 1].children.push(decodeXmlEntities(xml.slice(pos, lt)))
    }

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      pos = end < 0 ? len : end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      const content = end < 0 ? xml.slice(lt + 9) : xml.slice(lt + 9, end)
      stack[stack.length - 1].children.push(content)
      pos = end < 0 ? len : end + 3
      continue
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      pos = end < 0 ? len : end + 2
      continue
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2)
      pos = end < 0 ? len : end + 1
      continue
    }

    // Find closing '>' outside quoted attribute values
    let gt = -1
    let quote = ''
    for (let i = lt + 1; i < len; i++) {
      const ch = xml[i]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        gt = i
        break
      }
    }
    if (gt < 0) break

    const rawTag = xml.slice(lt + 1, gt).trim()
    pos = gt + 1
    if (!rawTag) continue

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim()
      const closeLocal = closeName.includes(':') ? closeName.slice(closeName.indexOf(':') + 1) : closeName
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeName || stack[i].localName === closeLocal) {
          stack.length = i
          break
        }
      }
      continue
    }

    const selfClosing = rawTag.endsWith('/')
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag
    const spaceIdx = body.search(/[\s/]/)
    const tag = spaceIdx < 0 ? body : body.slice(0, spaceIdx)
    const attrRaw = spaceIdx < 0 ? '' : body.slice(spaceIdx)
    const colon = tag.indexOf(':')
    const localName = colon >= 0 ? tag.slice(colon + 1) : tag

    const node: XmlNode = {
      tag,
      localName,
      attrs: attrRaw ? parseXmlAttrs(attrRaw) : {},
      children: []
    }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing && stack.length < 256) {
      stack.push(node)
    }
  }

  return root
}

function isXmlNode(child: XmlNode | string): child is XmlNode {
  return typeof child !== 'string'
}

function findAll(node: XmlNode, localName: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (!isXmlNode(child)) continue
    if (child.localName === localName) out.push(child)
    findAll(child, localName, out)
  }
  return out
}

function findFirst(node: XmlNode, localName: string): XmlNode | null {
  for (const child of node.children) {
    if (!isXmlNode(child)) continue
    if (child.localName === localName) return child
    const nested = findFirst(child, localName)
    if (nested) return nested
  }
  return null
}

function directChildren(node: XmlNode, localName: string): XmlNode[] {
  const out: XmlNode[] = []
  for (const child of node.children) {
    if (isXmlNode(child) && child.localName === localName) out.push(child)
  }
  return out
}

function textContent(node: XmlNode): string {
  let out = ''
  for (const child of node.children) {
    if (typeof child === 'string') out += child
    else out += textContent(child)
  }
  return out
}

function normalizeZipPath(baseDir: string, target: string): string {
  const cleaned = target.replace(/\\/g, '/')
  if (cleaned.startsWith('/')) return cleaned.replace(/^\/+/, '')
  return posix.normalize(baseDir ? `${baseDir}/${cleaned}` : cleaned).replace(/^\/+/, '')
}

async function zipImageToDataUrl(zip: JSZip, zipPath: string): Promise<string | null> {
  const entry =
    zip.file(zipPath) ??
    zip.filter((path) => path.toLowerCase() === zipPath.toLowerCase())[0] ??
    null
  if (!entry || entry.dir) return null
  const ext = extname(entry.name).toLowerCase()
  const mime = SUPPORTED_IMAGE_MIME[ext]
  if (!mime) return null
  const buf = await entry.async('nodebuffer')
  if (buf.byteLength === 0 || buf.byteLength > 15 * 1024 * 1024) return null
  return `data:${mime};base64,${buf.toString('base64')}`
}

// ---------------------------------------------------------------------------
// Tier 3A: Excel (.xlsx) -> Styled A4 Korean HTML
// ---------------------------------------------------------------------------

function parseColIndex(cellRef: string): number {
  const match = /^([A-Za-z]+)/.exec(cellRef)
  if (!match) return -1
  const letters = match[1].toUpperCase()
  let idx = 0
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64)
  }
  return idx - 1
}

function parseCellCoords(ref: string): { row: number; col: number } | null {
  const match = /^([A-Za-z]+)(\d+)$/.exec(ref.trim())
  if (!match) return null
  return { col: parseColIndex(match[1]), row: parseInt(match[2], 10) - 1 }
}

export async function parseXlsxToHtml(
  bytes: Uint8Array,
  fileName: string
): Promise<{ html: string; landscape: boolean }> {
  const zip = await JSZip.loadAsync(bytes)

  const sharedStrings: string[] = []
  const sstEntry = zip.file('xl/sharedStrings.xml')
  if (sstEntry) {
    const sstTree = parseXml(await sstEntry.async('string'))
    for (const si of findAll(sstTree, 'si')) {
      const tNodes = findAll(si, 't')
      sharedStrings.push(tNodes.map((t) => textContent(t)).join(''))
    }
  }

  const relMap = new Map<string, string>()
  const relsEntry = zip.file('xl/_rels/workbook.xml.rels')
  if (relsEntry) {
    const relsTree = parseXml(await relsEntry.async('string'))
    for (const rel of findAll(relsTree, 'Relationship')) {
      const id = rel.attrs['Id']
      const target = rel.attrs['Target']
      if (id && target) relMap.set(id, normalizeZipPath('xl', target))
    }
  }

  const sheets: Array<{ name: string; path: string }> = []
  const wbEntry = zip.file('xl/workbook.xml')
  if (wbEntry) {
    const wbTree = parseXml(await wbEntry.async('string'))
    for (const sheet of findAll(wbTree, 'sheet')) {
      const name = sheet.attrs['name'] || `Sheet ${sheets.length + 1}`
      const relId = sheet.attrs['id'] || sheet.attrs['r:id'] || ''
      const target = relMap.get(relId)
      if (target && zip.file(target)) {
        sheets.push({ name, path: target })
      }
    }
  }

  if (sheets.length === 0) {
    const fallbackFiles = zip
      .filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(path))
      .sort((a, b) => {
        const na = parseInt(a.name.match(/\d+/)?.[0] ?? '0', 10)
        const nb = parseInt(b.name.match(/\d+/)?.[0] ?? '0', 10)
        return na - nb
      })
    fallbackFiles.forEach((f, idx) => sheets.push({ name: `시트 ${idx + 1}`, path: f.name }))
  }

  if (sheets.length === 0) {
    throw new Error('Excel 파일에서 시트를 찾지 못했습니다.')
  }

  const MAX_ROWS = 500
  const MAX_COLS = 40
  let globalMaxCols = 0
  const sectionsHtml: string[] = []

  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sheet = sheets[sIdx]
    const entry = zip.file(sheet.path)
    if (!entry) continue
    const tree = parseXml(await entry.async('string'))

    // Parse merged cell regions
    const mergeMaster = new Map<string, { rowSpan: number; colSpan: number }>()
    const mergeCovered = new Set<string>()
    for (const mc of findAll(tree, 'mergeCell')) {
      const range = mc.attrs['ref']
      if (!range || !range.includes(':')) continue
      const [startRef, endRef] = range.split(':')
      const start = parseCellCoords(startRef)
      const end = parseCellCoords(endRef)
      if (!start || !end) continue
      const r1 = Math.min(start.row, end.row)
      const r2 = Math.min(Math.max(start.row, end.row), MAX_ROWS - 1)
      const c1 = Math.min(start.col, end.col)
      const c2 = Math.min(Math.max(start.col, end.col), MAX_COLS - 1)
      if (r1 >= MAX_ROWS || c1 >= MAX_COLS) continue
      mergeMaster.set(`${r1},${c1}`, { rowSpan: r2 - r1 + 1, colSpan: c2 - c1 + 1 })
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          if (r !== r1 || c !== c1) mergeCovered.add(`${r},${c}`)
        }
      }
    }

    const grid = new Map<number, Map<number, string>>()
    let maxRow = -1
    let maxCol = -1
    let truncatedRows = false

    const sheetData = findFirst(tree, 'sheetData')
    const rows = sheetData ? directChildren(sheetData, 'row') : findAll(tree, 'row')

    for (let rSeq = 0; rSeq < rows.length; rSeq++) {
      const rowNode = rows[rSeq]
      const rowNumAttr = parseInt(rowNode.attrs['r'] ?? '', 10)
      const rowIdx = Number.isFinite(rowNumAttr) && rowNumAttr > 0 ? rowNumAttr - 1 : rSeq
      if (rowIdx >= MAX_ROWS) {
        truncatedRows = true
        continue
      }

      const cells = directChildren(rowNode, 'c')
      let nextCol = 0
      for (const cell of cells) {
        const ref = cell.attrs['r'] ?? ''
        const parsedCol = ref ? parseColIndex(ref) : nextCol
        const colIdx = parsedCol >= 0 ? parsedCol : nextCol
        nextCol = colIdx + 1
        if (colIdx >= MAX_COLS) continue

        const type = cell.attrs['t'] ?? ''
        let value = ''
        if (type === 's') {
          const vNode = findFirst(cell, 'v')
          const idx = parseInt(vNode ? textContent(vNode).trim() : '', 10)
          value = Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : ''
        } else if (type === 'inlineStr') {
          value = findAll(cell, 't')
            .map((t) => textContent(t))
            .join('')
        } else if (type === 'b') {
          const vNode = findFirst(cell, 'v')
          value = vNode && textContent(vNode).trim() === '1' ? 'TRUE' : 'FALSE'
        } else {
          const vNode = findFirst(cell, 'v')
          value = vNode ? textContent(vNode) : ''
        }

        if (value !== '') {
          let rowMap = grid.get(rowIdx)
          if (!rowMap) {
            rowMap = new Map<number, string>()
            grid.set(rowIdx, rowMap)
          }
          rowMap.set(colIdx, value)
          if (rowIdx > maxRow) maxRow = rowIdx
          if (colIdx > maxCol) maxCol = colIdx
        }
      }
    }

    if (maxCol + 1 > globalMaxCols) globalMaxCols = maxCol + 1

    const sheetTitle = `<h2 class="sheet-title">${escapeHtml(sheet.name)}</h2>`
    if (maxRow < 0 || maxCol < 0) {
      sectionsHtml.push(
        `<section class="sheet${sIdx > 0 ? ' page-break' : ''}">${sheetTitle}<p class="empty-note">(빈 시트)</p></section>`
      )
      continue
    }

    const rowHtmlParts: string[] = []
    for (let r = 0; r <= maxRow; r++) {
      const rowMap = grid.get(r)
      const cellsHtml: string[] = []
      const tag = r === 0 ? 'th' : 'td'
      for (let c = 0; c <= maxCol; c++) {
        const key = `${r},${c}`
        if (mergeCovered.has(key)) continue
        const span = mergeMaster.get(key)
        const attrs: string[] = []
        if (span && span.colSpan > 1) attrs.push(`colspan="${Math.min(span.colSpan, maxCol - c + 1)}"`)
        if (span && span.rowSpan > 1) attrs.push(`rowspan="${Math.min(span.rowSpan, maxRow - r + 1)}"`)
        const rawVal = rowMap?.get(c) ?? ''
        const isNumeric = rawVal !== '' && /^-?\d[\d,]*(?:\.\d+)?%?$/.test(rawVal.trim())
        if (isNumeric && r > 0) attrs.push('class="num"')
        const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
        cellsHtml.push(`<${tag}${attrStr}>${escapeHtml(rawVal).replace(/\n/g, '<br/>')}</${tag}>`)
      }
      rowHtmlParts.push(`<tr>${cellsHtml.join('')}</tr>`)
    }

    const noteHtml = truncatedRows ? '<p class="empty-note">※ 500행 초과 데이터는 생략되었습니다.</p>' : ''
    sectionsHtml.push(
      `<section class="sheet${sIdx > 0 ? ' page-break' : ''}">${sheetTitle}<table><tbody>${rowHtmlParts.join('')}</tbody></table>${noteHtml}</section>`
    )
  }

  const landscape = globalMaxCols >= 7
  const pageRule = landscape ? 'A4 landscape' : 'A4 portrait'
  const fontSize = globalMaxCols >= 12 ? '7.5pt' : globalMaxCols >= 8 ? '8.5pt' : '9.5pt'

  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: file:; style-src 'unsafe-inline'; font-src 'self' data:;" />
<title>${escapeHtml(fileName || 'Excel 문서')}</title>
<style>
  @page { size: ${pageRule}; margin: 12mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #111827;
    font-family: 'Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', sans-serif;
    font-size: ${fontSize};
    line-height: 1.4;
  }
  .page-break { page-break-before: always; break-before: page; }
  .sheet-title {
    margin: 0 0 8px;
    font-size: 12pt;
    font-weight: 700;
    color: #0f172a;
    border-bottom: 2px solid #334155;
    padding-bottom: 4px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: auto;
  }
  th, td {
    border: 1px solid #94a3b8;
    padding: 4px 6px;
    vertical-align: top;
    text-align: left;
    word-break: break-word;
  }
  th {
    background: #f1f5f9;
    font-weight: 700;
    color: #0f172a;
  }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .empty-note { color: #64748b; font-size: 9pt; margin-top: 6px; }
</style>
</head>
<body>
${sectionsHtml.join('\n')}
</body>
</html>`

  return { html, landscape }
}

// ---------------------------------------------------------------------------
// Tier 3B: PowerPoint (.pptx) -> Crisp 16:9 Landscape Slide HTML
// ---------------------------------------------------------------------------

function extractDrawingParagraphHtml(pNode: XmlNode): string {
  const parts: string[] = []
  for (const child of pNode.children) {
    if (!isXmlNode(child)) continue
    if (child.localName === 'r' || child.localName === 'fld') {
      const tNode = findFirst(child, 't')
      if (tNode) parts.push(escapeHtml(textContent(tNode)))
    } else if (child.localName === 'br') {
      parts.push('<br/>')
    } else if (child.localName === 't') {
      parts.push(escapeHtml(textContent(child)))
    }
  }
  return parts.join('')
}

export async function parsePptxToHtml(bytes: Uint8Array, fileName: string): Promise<string> {
  const zip = await JSZip.loadAsync(bytes)
  const slideEntries = zip
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
    .sort((a, b) => {
      const na = parseInt(a.name.match(/slide(\d+)\.xml$/i)?.[1] ?? '0', 10)
      const nb = parseInt(b.name.match(/slide(\d+)\.xml$/i)?.[1] ?? '0', 10)
      return na - nb
    })

  if (slideEntries.length === 0) {
    throw new Error('PowerPoint 파일에서 슬라이드를 찾지 못했습니다.')
  }

  const slidesHtml: string[] = []

  for (let i = 0; i < slideEntries.length; i++) {
    const entry = slideEntries[i]
    const slideTree = parseXml(await entry.async('string'))

    // Parse slide relationships for embedded images
    const relMap = new Map<string, string>()
    const slideBaseName = entry.name.split('/').pop() ?? ''
    const relsEntry = zip.file(`ppt/slides/_rels/${slideBaseName}.rels`)
    if (relsEntry) {
      const relsTree = parseXml(await relsEntry.async('string'))
      for (const rel of findAll(relsTree, 'Relationship')) {
        const id = rel.attrs['Id']
        const target = rel.attrs['Target']
        if (id && target) relMap.set(id, normalizeZipPath('ppt/slides', target))
      }
    }

    let titleHtml = ''
    const bodyBlocks: string[] = []

    const spTree = findFirst(slideTree, 'spTree') ?? slideTree

    // Shapes (text boxes, titles, subtitles)
    for (const sp of findAll(spTree, 'sp')) {
      const ph = findFirst(sp, 'ph')
      const phType = (ph?.attrs['type'] ?? '').toLowerCase()
      const isTitle = phType === 'title' || phType === 'ctrtitle'
      const txBody = findFirst(sp, 'txBody')
      if (!txBody) continue

      const paragraphs = directChildren(txBody, 'p')
        .map((p) => extractDrawingParagraphHtml(p).trim())
        .filter(Boolean)
      if (paragraphs.length === 0) continue

      if (isTitle && !titleHtml) {
        titleHtml = `<h1 class="slide-title">${paragraphs.join('<br/>')}</h1>`
      } else {
        bodyBlocks.push(paragraphs.map((p) => `<p class="slide-p">${p}</p>`).join(''))
      }
    }

    // Tables inside graphicFrame
    for (const tbl of findAll(spTree, 'tbl')) {
      const trs = directChildren(tbl, 'tr')
      const rowsHtml: string[] = []
      for (let rIdx = 0; rIdx < trs.length; rIdx++) {
        const tcs = directChildren(trs[rIdx], 'tc')
        const cellTag = rIdx === 0 ? 'th' : 'td'
        const cellsHtml = tcs.map((tc) => {
          const text = findAll(tc, 'p')
            .map((p) => extractDrawingParagraphHtml(p).trim())
            .filter(Boolean)
            .join('<br/>')
          return `<${cellTag}>${text}</${cellTag}>`
        })
        rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`)
      }
      if (rowsHtml.length > 0) {
        bodyBlocks.push(`<table class="slide-table"><tbody>${rowsHtml.join('')}</tbody></table>`)
      }
    }

    // Embedded images (<a:blip r:embed="rId..."/>)
    const seenEmbeds = new Set<string>()
    const imgTags: string[] = []
    for (const blip of findAll(spTree, 'blip')) {
      const rId = blip.attrs['embed'] || blip.attrs['r:embed']
      if (!rId || seenEmbeds.has(rId)) continue
      seenEmbeds.add(rId)
      const mediaPath = relMap.get(rId)
      if (!mediaPath) continue
      const dataUrl = await zipImageToDataUrl(zip, mediaPath)
      if (dataUrl) {
        imgTags.push(`<img class="slide-img" src="${dataUrl}" alt="" />`)
      }
    }

    const mediaHtml = imgTags.length > 0 ? `<div class="slide-media">${imgTags.join('')}</div>` : ''
    const hasBody = bodyBlocks.length > 0
    const contentHtml =
      hasBody && mediaHtml
        ? `<div class="slide-split"><div class="slide-text">${bodyBlocks.join('')}</div>${mediaHtml}</div>`
        : `<div class="slide-text">${bodyBlocks.join('')}</div>${mediaHtml}`

    slidesHtml.push(`
      <section class="slide">
        <div class="slide-card">
          ${titleHtml || `<h1 class="slide-title slide-title-muted">슬라이드 ${i + 1}</h1>`}
          <div class="slide-body">${contentHtml}</div>
          <div class="slide-footer">${i + 1} / ${slideEntries.length}</div>
        </div>
      </section>`)
  }

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: file:; style-src 'unsafe-inline'; font-src 'self' data:;" />
<title>${escapeHtml(fileName || 'PowerPoint 문서')}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #0f172a;
    font-family: 'Malgun Gothic', '맑은 고딕', 'Apple SD Gothic Neo', sans-serif;
    font-size: 11.5pt;
    line-height: 1.5;
    word-break: keep-all;
  }
  .slide {
    width: 100%;
    height: 185mm;
    display: flex;
    align-items: center;
    justify-content: center;
    page-break-after: always;
    break-after: page;
  }
  .slide:last-child { page-break-after: auto; break-after: auto; }
  .slide-card {
    width: 100%;
    height: 100%;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 12mm 14mm 10mm;
    display: flex;
    flex-direction: column;
    position: relative;
    background: #ffffff;
    overflow: hidden;
  }
  .slide-title {
    margin: 0 0 8mm;
    font-size: 20pt;
    font-weight: 700;
    color: #0f172a;
    border-bottom: 2px solid #2563eb;
    padding-bottom: 3mm;
  }
  .slide-title-muted { color: #64748b; font-size: 14pt; border-bottom-color: #cbd5e1; }
  .slide-body { flex: 1; overflow: hidden; }
  .slide-split { display: flex; gap: 8mm; height: 100%; }
  .slide-split .slide-text { flex: 1.2; }
  .slide-split .slide-media { flex: 1; }
  .slide-p { margin: 0 0 3.5mm; }
  .slide-table {
    width: 100%;
    border-collapse: collapse;
    margin: 3mm 0;
    font-size: 9.5pt;
  }
  .slide-table th, .slide-table td {
    border: 1px solid #94a3b8;
    padding: 4px 7px;
    text-align: left;
    vertical-align: top;
  }
  .slide-table th { background: #f1f5f9; font-weight: 700; }
  .slide-media {
    display: flex;
    flex-wrap: wrap;
    gap: 4mm;
    align-items: center;
    justify-content: center;
    margin-top: 3mm;
  }
  .slide-img {
    max-width: 100%;
    max-height: 115mm;
    object-fit: contain;
    border-radius: 3px;
  }
  .slide-footer {
    position: absolute;
    right: 12mm;
    bottom: 5mm;
    font-size: 9pt;
    color: #64748b;
  }
</style>
</head>
<body>
${slidesHtml.join('\n')}
</body>
</html>`
}

// ---------------------------------------------------------------------------
// Tier 3C: HWPX (.hwpx, KS X 6101 OWPML ZIP) -> Clean A4 Korean HTML
// ---------------------------------------------------------------------------

async function buildHwpxImageMap(zip: JSZip): Promise<Map<string, string>> {
  const map = new Map<string, string>()

  // 1. Index manifest entries in Contents/content.hpf (if present)
  const hpfEntry =
    zip.file('Contents/content.hpf') ??
    zip.filter((path) => /^contents\/content\.hpf$/i.test(path))[0] ??
    null
  if (hpfEntry) {
    const hpfTree = parseXml(await hpfEntry.async('string'))
    for (const item of findAll(hpfTree, 'item')) {
      const id = item.attrs['id']
      const href = item.attrs['href']
      if (!id || !href) continue
      const target = normalizeZipPath('', href)
      const dataUrl =
        (await zipImageToDataUrl(zip, target)) ??
        (await zipImageToDataUrl(zip, normalizeZipPath('Contents', href)))
      if (dataUrl) {
        map.set(id, dataUrl)
        map.set(id.toLowerCase(), dataUrl)
      }
    }
  }

  // 2. Also index all BinData/* entries directly by filename and base ID
  const binEntries = zip.filter((path) => /^bindata\//i.test(path) && !path.endsWith('/'))
  for (const entry of binEntries) {
    const dataUrl = await zipImageToDataUrl(zip, entry.name)
    if (!dataUrl) continue
    const fileName = entry.name.split('/').pop() ?? ''
    const baseId = fileName.replace(/\.[^.]+$/, '')
    for (const key of [entry.name, fileName, baseId, baseId.toLowerCase()]) {
      if (key && !map.has(key)) map.set(key, dataUrl)
    }
  }

  return map
}

function renderHwpxTextNode(tNode: XmlNode): string {
  const parts: string[] = []
  for (const child of tNode.children) {
    if (typeof child === 'string') {
      parts.push(escapeHtml(child))
    } else if (child.localName === 'lineBreak') {
      parts.push('<br/>')
    } else if (child.localName === 'tab') {
      parts.push('&nbsp;&nbsp;&nbsp;&nbsp;')
    } else if (child.localName === 'fwSpace' || child.localName === 'nbSpace') {
      parts.push('&nbsp;')
    } else if (child.localName === 'hyphen') {
      parts.push('-')
    } else {
      parts.push(escapeHtml(textContent(child)))
    }
  }
  return parts.join('')
}

function renderHwpxTable(tblNode: XmlNode, imageMap: Map<string, string>): string {
  const trNodes = directChildren(tblNode, 'tr')
  if (trNodes.length === 0) return ''

  const rowsHtml: string[] = []
  for (const tr of trNodes) {
    const tcNodes = directChildren(tr, 'tc')
    const cellsHtml: string[] = []
    for (const tc of tcNodes) {
      const spanNode = findFirst(tc, 'cellSpan')
      const colSpan = parseInt(spanNode?.attrs['colSpan'] ?? tc.attrs['colSpan'] ?? '1', 10)
      const rowSpan = parseInt(spanNode?.attrs['rowSpan'] ?? tc.attrs['rowSpan'] ?? '1', 10)
      const attrs: string[] = []
      if (Number.isFinite(colSpan) && colSpan > 1) attrs.push(`colspan="${colSpan}"`)
      if (Number.isFinite(rowSpan) && rowSpan > 1) attrs.push(`rowspan="${rowSpan}"`)

      const subList = findFirst(tc, 'subList')
      const cellParagraphs = subList ? directChildren(subList, 'p') : directChildren(tc, 'p')
      const inner = cellParagraphs.map((p) => renderHwpxParagraph(p, imageMap, true)).join('')
      const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
      cellsHtml.push(`<td${attrStr}>${inner || '&nbsp;'}</td>`)
    }
    rowsHtml.push(`<tr>${cellsHtml.join('')}</tr>`)
  }

  return `<table class="hwp-table"><tbody>${rowsHtml.join('')}</tbody></table>`
}

function renderHwpxPicture(picNode: XmlNode, imageMap: Map<string, string>): string {
  const imgNode = findFirst(picNode, 'img')
  const ref =
    imgNode?.attrs['binaryItemIDRef'] ||
    imgNode?.attrs['binItemIDRef'] ||
    picNode.attrs['binaryItemIDRef'] ||
    ''
  if (!ref) return ''
  const dataUrl = imageMap.get(ref) ?? imageMap.get(ref.toLowerCase())
  if (!dataUrl) return ''
  return `<div class="hwp-pic"><img src="${dataUrl}" alt="" /></div>`
}

function renderHwpxParagraph(pNode: XmlNode, imageMap: Map<string, string>, inCell = false): string {
  const blocks: string[] = []
  let inlineParts: string[] = []

  const flushInline = (): void => {
    const joined = inlineParts.join('')
    inlineParts = []
    if (joined.trim() !== '' || (!inCell && blocks.length === 0)) {
      blocks.push(`<p${inCell ? ' class="cell-p"' : ''}>${joined || '&nbsp;'}</p>`)
    }
  }

  const walkRun = (node: XmlNode): void => {
    for (const child of node.children) {
      if (!isXmlNode(child)) continue
      if (child.localName === 't') {
        inlineParts.push(renderHwpxTextNode(child))
      } else if (child.localName === 'tbl') {
        if (inlineParts.length > 0) flushInline()
        const tblHtml = renderHwpxTable(child, imageMap)
        if (tblHtml) blocks.push(tblHtml)
      } else if (child.localName === 'pic') {
        if (inlineParts.length > 0) flushInline()
        const picHtml = renderHwpxPicture(child, imageMap)
        if (picHtml) blocks.push(picHtml)
      } else if (child.localName === 'run' || child.localName === 'ctrl') {
        walkRun(child)
      }
    }
  }

  walkRun(pNode)
  if (inlineParts.length > 0 || blocks.length === 0) {
    flushInline()
  }

  return blocks.join('')
}

export async function parseHwpxToHtml(bytes: Uint8Array, fileName: string): Promise<string> {
  const zip = await JSZip.loadAsync(bytes)
  const sectionEntries = zip
    .filter((path) => /^contents\/section\d+\.xml$/i.test(path))
    .sort((a, b) => {
      const na = parseInt(a.name.match(/section(\d+)\.xml$/i)?.[1] ?? '0', 10)
      const nb = parseInt(b.name.match(/section(\d+)\.xml$/i)?.[1] ?? '0', 10)
      return na - nb
    })

  if (sectionEntries.length === 0) {
    throw new Error('HWPX 파일에서 본문 섹션을 찾지 못했습니다.')
  }

  const imageMap = await buildHwpxImageMap(zip)
  const sectionBlocks: string[] = []

  for (let i = 0; i < sectionEntries.length; i++) {
    const xml = await sectionEntries[i].async('string')
    const tree = parseXml(xml)
    const secNode = findFirst(tree, 'sec') ?? tree
    const paragraphs = directChildren(secNode, 'p')
    const body = paragraphs.map((p) => renderHwpxParagraph(p, imageMap, false)).join('\n')
    sectionBlocks.push(
      `<section class="hwp-section${i > 0 ? ' page-break' : ''}">${body || '<p></p>'}</section>`
    )
  }

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: file:; style-src 'unsafe-inline'; font-src 'self' data:;" />
<title>${escapeHtml(fileName || '한글 문서')}</title>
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
    line-height: 1.6;
    word-break: keep-all;
    overflow-wrap: break-word;
  }
  .page-break { page-break-before: always; break-before: page; }
  p { margin: 0 0 0.45em; }
  p.cell-p { margin: 0 0 0.25em; }
  p.cell-p:last-child { margin-bottom: 0; }
  table.hwp-table {
    border-collapse: collapse;
    width: 100%;
    margin: 0.65em 0;
    font-size: 9.5pt;
  }
  table.hwp-table td, table.hwp-table th {
    border: 1px solid #64748b;
    padding: 5px 8px;
    vertical-align: top;
    text-align: left;
  }
  .hwp-pic { margin: 0.5em 0; text-align: center; }
  .hwp-pic img { max-width: 100%; height: auto; display: inline-block; }
</style>
</head>
<body>
${sectionBlocks.join('\n')}
</body>
</html>`
}

// ---------------------------------------------------------------------------
// Hidden Chromium printToPDF renderer (Tier 3 shared engine)
// ---------------------------------------------------------------------------

async function renderHtmlToPdf(
  html: string,
  dir: string,
  options: { landscape?: boolean; marginInches?: number } = {}
): Promise<Buffer> {
  const htmlPath = join(dir, 'document.html')
  await writeFile(htmlPath, html, 'utf8')

  const landscape = Boolean(options.landscape)
  const margin = options.marginInches ?? 0.5

  let win: BrowserWindow | null = null
  try {
    win = new BrowserWindow({
      show: false,
      width: landscape ? 1123 : 794,
      height: landscape ? 794 : 1123,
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
      landscape,
      printBackground: true,
      margins: { top: margin, bottom: margin, left: margin, right: margin }
    })
    if (!isPdfBuffer(pdf)) {
      throw new Error('문서를 PDF로 렌더링하지 못했습니다.')
    }
    return pdf
  } finally {
    if (win && !win.isDestroyed()) win.destroy()
  }
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export async function convertOfficeToPdf(bytes: Uint8Array, fileName: string): Promise<ArrayBuffer> {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('문서 파일이 비어 있습니다.')
  }
  if (bytes.byteLength > MAX_OFFICE_INPUT_BYTES) {
    throw new Error('문서 파일은 최대 50MB까지 열 수 있습니다.')
  }

  const ext = extname(fileName || '').toLowerCase()

  if (ext === '.docx' || ext === '.doc') {
    return convertWordToPdf(bytes, fileName)
  }

  const isExcel = ext === '.xlsx' || ext === '.xls'
  const isPpt = ext === '.pptx' || ext === '.ppt'
  const isHwp = ext === '.hwpx' || ext === '.hwp'

  if (!isExcel && !isPpt && !isHwp) {
    throw new Error(`지원하지 않는 문서 형식입니다: ${ext || '(알 수 없음)'}`)
  }

  const dir = await mkdtemp(join(tmpdir(), 'docuedit-office-'))
  const inPath = join(dir, `input${ext}`)
  const outPath = join(dir, 'output.pdf')

  try {
    await writeFile(inPath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))

    // Tier 1: Native Windows COM automation
    if (isExcel) {
      const pdf = await tryPowerShellCom(dir, 'convert-excel.ps1', EXCEL_COM_SCRIPT, inPath, outPath, OFFICE_TIMEOUT_MS)
      if (pdf) return toArrayBuffer(pdf)
    } else if (isPpt) {
      const pdf = await tryPowerShellCom(dir, 'convert-ppt.ps1', PPT_COM_SCRIPT, inPath, outPath, OFFICE_TIMEOUT_MS)
      if (pdf) return toArrayBuffer(pdf)
    } else if (isHwp) {
      const pdf = await tryPowerShellCom(dir, 'convert-hwp.ps1', HWP_COM_SCRIPT, inPath, outPath, HWP_TIMEOUT_MS)
      if (pdf) return toArrayBuffer(pdf)
    }

    // Tier 2: LibreOffice headless
    const loPdf = await tryLibreOffice(dir, inPath)
    if (loPdf) return toArrayBuffer(loPdf)

    // Tier 3: Pure-JS ZIP/XML parser + hidden Chromium printToPDF
    if (ext === '.xls') throw new Error(LEGACY_XLS_ERROR)
    if (ext === '.ppt') throw new Error(LEGACY_PPT_ERROR)
    if (ext === '.hwp') throw new Error(LEGACY_HWP_ERROR)

    if (ext === '.xlsx') {
      const { html, landscape } = await parseXlsxToHtml(bytes, fileName)
      const pdf = await renderHtmlToPdf(html, dir, { landscape, marginInches: 0.45 })
      return toArrayBuffer(pdf)
    }

    if (ext === '.pptx') {
      const html = await parsePptxToHtml(bytes, fileName)
      const pdf = await renderHtmlToPdf(html, dir, { landscape: true, marginInches: 0.35 })
      return toArrayBuffer(pdf)
    }

    // .hwpx
    const html = await parseHwpxToHtml(bytes, fileName)
    const pdf = await renderHtmlToPdf(html, dir, { landscape: false, marginInches: 0.6 })
    return toArrayBuffer(pdf)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
