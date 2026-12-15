import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { readPage, type PassRequest } from './winOcrPage'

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

interface ReadyState {
  child: ChildProcessWithoutNullStreams
  queue: Array<{
    request: string
    resolve: (value: ParsedPass | null) => void
    reject: (error: Error) => void
  }>
  busy: boolean
  failed: boolean
  /** Worker understands JSON requests with scale/crop/pad/gamma. */
  passes: boolean
}

interface ParsedPass extends WinOcrResult {
  width: number
  height: number
  bgShare?: number
  inkShare?: number
  cleaned?: number
}

let state: ReadyState | null = null
let starting: Promise<ReadyState | null> | null = null

function asList<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function parseResult(line: string): ParsedPass | null {
  const data = JSON.parse(line) as {
    ok?: boolean
    error?: string
    width?: number
    height?: number
    bgShare?: number
    inkShare?: number
    cleaned?: number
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
  return {
    text: texts.join('\n'),
    words,
    width: Number(data.width) || 0,
    height: Number(data.height) || 0,
    bgShare: Number(data.bgShare) || 0,
    inkShare: Number(data.inkShare) || 0,
    cleaned: Number(data.cleaned) || 0
  }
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
  current.child.stdin.write(`${job.request}\n`)
}

function scriptCandidates(): string[] {
  const resources = process.resourcesPath || ''
  return [
    join(__dirname, '../win-ocr-worker.ps1'),
    resources ? join(resources, 'win-ocr-worker.ps1') : '',
    join(__dirname, '../../scripts/win-ocr-worker.ps1'),
    join(__dirname, '../scripts/win-ocr-worker.ps1')
  ].filter((file) => file.length > 0 && existsSync(file))
}

function scriptFile(): string | null {
  return scriptCandidates()[0] ?? null
}

function startWorker(): Promise<ReadyState | null> {
  if (state && !state.failed) return Promise.resolve(state)
  if (starting) return starting
  const file = scriptFile()
  if (!file) return Promise.resolve(null)
  starting = new Promise<ReadyState | null>((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', file],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )
    const next: ReadyState = { child, queue: [], busy: false, failed: false, passes: false }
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
        const ready = JSON.parse(line) as { ok?: boolean; proto?: number }
        if (!ready.ok) {
          fail()
          return
        }
        next.passes = Number(ready.proto) >= 2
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
  }).finally(() => {
    starting = null
  })
  return starting
}

function send(worker: ReadyState, request: string): Promise<ParsedPass | null> {
  return new Promise<ParsedPass | null>((resolve, reject) => {
    worker.queue.push({ request, resolve, reject })
    pump(worker)
  })
}

export function warmupWindowsOcr(): void {
  if (process.platform !== 'win32') return
  void startWorker().catch(() => undefined)
}

/**
 * Long edge of the first page pass. The renderer sends the full page raster; reading it whole at this size
 * scored best (scripts/win-ocr-test/raster.ts), while line re-reads crop the full-resolution pixels.
 */
const FIRST_PASS_EDGE = 2800

function imageEdge(bytes: Uint8Array): number {
  if (bytes.length < 24) return 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    return Math.max(view.getUint32(16), view.getUint32(20))
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) break
      const marker = bytes[i + 1]
      if (marker === 0xd9 || marker === 0xda) break
      const len = view.getUint16(i + 2)
      if (len < 2) break
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
        return Math.max(view.getUint16(i + 5), view.getUint16(i + 7))
      }
      i += 2 + len
    }
  }
  return 0
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8
}

export async function recognizeWithWindows(png: Uint8Array): Promise<WinOcrResult | null> {
  const worker = await startWorker()
  if (!worker) return null
  const dir = await mkdtemp(join(tmpdir(), 'docuedit-ocr-'))
  const file = join(dir, isJpegBytes(png) ? 'page.jpg' : 'page.png')
  try {
    await writeFile(file, png)
    if (!worker.passes) return await send(worker, file)
    const edge = imageEdge(png)
    const baseScale = edge > FIRST_PASS_EDGE ? FIRST_PASS_EDGE / edge : 1
    const read = await readPage((req: PassRequest) => send(worker, JSON.stringify({ path: file, ...req })), { baseScale })
    if (!read) return null
    const lines: string[][] = []
    for (const word of read.words) (lines[word.line] ??= []).push(word.text)
    return { text: lines.filter(Boolean).map((list) => list.join(' ')).join('\n'), words: read.words }
  } catch {
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
