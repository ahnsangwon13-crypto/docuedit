import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

export interface WinOcrWord {
  text: string
  x: number
  y: number
  width: number
  height: number
  line: number
}

export interface WinOcrResult {
  text: string
  words: WinOcrWord[]
}

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await([object]$WinRtTask, [type]$ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
$engine = $null
foreach ($tag in @('ko', 'ko-KR')) {
  try {
    $lang = [Windows.Globalization.Language]::new($tag)
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    if ($engine) { break }
  } catch {}
}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) {
  [Console]::Out.WriteLine('{"ok":false,"error":"no-engine"}')
  [Console]::Out.Flush()
  exit 1
}
[Console]::Out.WriteLine('{"ok":true,"ready":true}')
[Console]::Out.Flush()
while ($true) {
  $path = [Console]::In.ReadLine()
  if ($null -eq $path) { break }
  $path = $path.Trim()
  if ($path -eq '' ) { continue }
  if ($path -eq 'EXIT') { break }
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $bgra = [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8
    $alpha = [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
    if ($bitmap.BitmapPixelFormat -ne $bgra -or $bitmap.BitmapAlphaMode -ne $alpha) {
      $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bitmap, $bgra, $alpha)
    }
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = New-Object System.Collections.Generic.List[object]
    $li = 0
    foreach ($line in $result.Lines) {
      $words = New-Object System.Collections.Generic.List[object]
      foreach ($word in $line.Words) {
        $b = $word.BoundingRect
        $words.Add([ordered]@{
          text = [string]$word.Text
          x = [double]$b.X
          y = [double]$b.Y
          width = [double]$b.Width
          height = [double]$b.Height
          line = $li
        })
      }
      $lines.Add([ordered]@{ text = [string]$line.Text; words = $words })
      $li++
    }
    $json = @{ ok = $true; lines = $lines } | ConvertTo-Json -Compress -Depth 6
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
    $bitmap.Dispose()
    $stream.Dispose()
  } catch {
    $msg = ($_.Exception.Message -replace '\\\\', '/' -replace '"', "'")
    [Console]::Out.WriteLine(('{"ok":false,"error":"' + $msg + '"}'))
    [Console]::Out.Flush()
  }
}
`

interface ReadyState {
  child: ChildProcessWithoutNullStreams
  queue: Array<{
    path: string
    resolve: (value: WinOcrResult | null) => void
    reject: (error: Error) => void
  }>
  busy: boolean
  failed: boolean
}

let state: ReadyState | null = null
let starting: Promise<ReadyState | null> | null = null

function asList<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function parseResult(line: string): WinOcrResult | null {
  const data = JSON.parse(line) as {
    ok?: boolean
    error?: string
    lines?: Array<{ text?: string; words?: WinOcrWord | WinOcrWord[] }> | { text?: string; words?: WinOcrWord | WinOcrWord[] }
  }
  if (!data.ok) return null
  const words: WinOcrWord[] = []
  const texts: string[] = []
  let rowIndex = 0
  for (const row of asList(data.lines)) {
    if (row.text) texts.push(row.text)
    for (const word of asList(row.words)) {
      const width = Number(word.width)
      const height = Number(word.height)
      const line = Number(word.line)
      if (!word.text || !Number.isFinite(width) || width < 1) continue
      words.push({
        text: word.text,
        x: Number(word.x) || 0,
        y: Number(word.y) || 0,
        width: Math.max(2, width),
        height: Math.max(4, Number.isFinite(height) ? height : 4),
        line: Number.isFinite(line) ? line : rowIndex
      })
    }
    rowIndex += 1
  }
  return { text: texts.join('\n'), words }
}

function pump(current: ReadyState): void {
  if (current.busy || current.queue.length === 0) return
  const job = current.queue.shift()
  if (!job) return
  current.busy = true
  const timer = setTimeout(() => {
    job.reject(new Error('Windows OCR 시간이 초과되었습니다.'))
    current.busy = false
    current.child.kill()
    state = null
  }, 25_000)
  const onLine = (line: string): void => {
    clearTimeout(timer)
    current.child.stdout.off('data', onData)
    current.busy = false
    try {
      job.resolve(parseResult(line))
    } catch (error) {
      job.reject(error instanceof Error ? error : new Error('OCR 결과를 읽지 못했습니다.'))
    }
    pump(current)
  }
  let pending = Buffer.alloc(0)
  const onData = (chunk: Buffer | string): void => {
    pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk])
    const nl = pending.indexOf(0x0a)
    if (nl < 0) return
    const line = pending.subarray(0, nl).toString('utf8').replace(/\r$/, '').trim()
    pending = Buffer.from(pending.subarray(nl + 1))
    if (line) onLine(line)
  }
  current.child.stdout.on('data', onData)
  current.child.stdin.write(`${job.path}\n`)
}

function scriptCandidates(): string[] {
  const resources = process.resourcesPath || ''
  return [
    resources ? join(resources, 'win-ocr-worker.ps1') : '',
    join(__dirname, '../../scripts/win-ocr-worker.ps1'),
    join(__dirname, '../scripts/win-ocr-worker.ps1')
  ].filter((file) => file.length > 0 && existsSync(file))
}

async function scriptFile(): Promise<string> {
  const existing = scriptCandidates()[0]
  if (existing) return existing
  const file = join(tmpdir(), 'docuedit-win-ocr.ps1')
  await writeFile(file, SCRIPT, 'utf8')
  return file
}

function startWorker(): Promise<ReadyState | null> {
  if (state && !state.failed) return Promise.resolve(state)
  if (starting) return starting
  starting = scriptFile().then(
    (file) =>
      new Promise<ReadyState | null>((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )
    const next: ReadyState = { child, queue: [], busy: false, failed: false }
    let pending = Buffer.alloc(0)
    const fail = (): void => {
      next.failed = true
      if (state === next) state = null
      resolve(null)
    }
    const onReady = (chunk: Buffer | string): void => {
      pending = Buffer.concat([pending, typeof chunk === 'string' ? Buffer.from(chunk) : chunk])
      const nl = pending.indexOf(0x0a)
      if (nl < 0) return
      child.stdout.off('data', onReady)
      const line = pending.subarray(0, nl).toString('utf8').replace(/\r$/, '').trim()
      try {
        const ready = JSON.parse(line) as { ok?: boolean }
        if (!ready.ok) {
          fail()
          return
        }
        state = next
        resolve(next)
      } catch {
        fail()
      }
    }
    child.stdout.on('data', onReady)
    child.on('error', fail)
    child.on('exit', () => {
      next.failed = true
      if (state === next) state = null
      for (const job of next.queue) job.resolve(null)
      next.queue = []
    })
    setTimeout(() => {
      if (!state) fail()
    }, 12_000)
      })
  ).finally(() => {
    starting = null
  })
  return starting
}

export async function recognizeWithWindows(png: Uint8Array): Promise<WinOcrResult | null> {
  const worker = await startWorker()
  if (!worker) return null
  const dir = await mkdtemp(join(tmpdir(), 'docuedit-ocr-'))
  const file = join(dir, 'page.png')
  try {
    await writeFile(file, png)
    return await new Promise<WinOcrResult | null>((resolve, reject) => {
      worker.queue.push({ path: file, resolve, reject })
      pump(worker)
    })
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
