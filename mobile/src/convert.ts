import { Capacitor, registerPlugin } from '@capacitor/core'
import { canvasToPngUrl } from '../../src/renderer/src/lib/images'
import { askPdfPassword, clearPasswordPrompt } from '../../src/renderer/src/lib/passwordPrompt'
import type { PageItem } from '../../src/renderer/src/types'
import { base64, isApp, PIECE } from './deliver'

// Word, Excel, PowerPoint and Hangul files are converted on the phone itself; nothing is sent anywhere.
// The engines are large, so they are loaded only when such a file is opened.

const OFFICE = /\.(docx?|docm|rtf|odt|xlsx?|xlsm|ods|csv|pptx?|pptm|ppsx?|odp)$/i
const HANGUL = /\.(hwpx?|hwt)$/i
/** Hangul pages are laid out at 96 DPI; page units are PDF points times two. */
const UNITS_PER_PX = 1.5
const HANGUL_SCALE = 3

export const isOfficeFile = (file: File): boolean => OFFICE.test(file.name)
export const isHangulFile = (file: File): boolean => HANGUL.test(file.name)

type Say = (message: string) => void
interface Part {
  bytes: number
  parts: string[]
}

const asset = (path: string): string => new URL(`engines/${path}`, document.baseURI).toString()

class DownloadError extends Error {}

/** Gets one engine file completely; a phone's connection often breaks for a moment. */
async function download(path: string): Promise<Blob> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(asset(path))
      if (response.ok) return await response.blob()
      console.warn(`engine file ${path}: ${response.status}`)
    } catch (error) {
      console.warn(`engine file ${path}`, error)
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1000 * (attempt + 1)))
  }
  throw new DownloadError('변환 도구를 받지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.')
}

let manifest: Promise<Record<string, Part>> | null = null

/** Engine files are stored compressed and in pieces, because the web host limits the size of one file. */
async function loadEngineFile(key: string, type: string, say: Say): Promise<Blob> {
  manifest ??= download('engines.json').then(async (list) => JSON.parse(await list.text()) as Record<string, Part>)
  manifest.catch(() => (manifest = null))
  const entry = (await manifest)[key]
  if (!entry) throw new Error(`unknown engine file ${key}`)
  const pieces: Blob[] = []
  for (const [i, part] of entry.parts.entries()) {
    say(`변환 도구를 불러오는 중 (${i + 1}/${entry.parts.length})`)
    pieces.push(await download(part))
  }
  const plain = await new Response(new Blob(pieces).stream().pipeThrough(new DecompressionStream('gzip'))).blob()
  if (plain.size !== entry.bytes) throw new Error(`engine file ${key} is incomplete`)
  return new Blob([plain], { type })
}

let hangul: Promise<typeof import('@rhwp/core')> | null = null

function hangulEngine(say: Say): Promise<typeof import('@rhwp/core')> {
  hangul ??= (async () => {
    const wasm = await loadEngineFile('rhwp.wasm', 'application/wasm', say)
    const engine = await import('@rhwp/core')
    const ctx = document.createElement('canvas').getContext('2d')
    // The engine lays text out with the widths of the fonts this phone really has.
    Object.assign(globalThis, {
      measureTextWidth: (font: string, text: string) => {
        if (!ctx) return 0
        ctx.font = font
        return ctx.measureText(text).width
      }
    })
    await engine.default({ module_or_path: await wasm.arrayBuffer() })
    return engine
  })()
  hangul.catch(() => (hangul = null))
  return hangul
}

export async function hangulToPages(file: File, say: Say, onPage: (page: PageItem) => void): Promise<void> {
  const { HwpDocument } = await hangulEngine(say)
  const data = new Uint8Array(await file.arrayBuffer())
  let doc: InstanceType<typeof HwpDocument> | null = null
  let unlockedPassword: string | undefined
  try {
    doc = new HwpDocument(data)
  } catch (error) {
    if (!/비밀번호|암호|password|encrypt/i.test(String(error))) throw new Error(`${file.name} 파일을 열지 못했습니다.`)
    for (let wrong = false; !doc; wrong = true) {
      const password = await askPdfPassword(file.name, wrong)
      if (password === null) throw new Error(`${file.name} 비밀번호 입력을 취소했습니다.`)
      try {
        doc = HwpDocument.openWithPassword(data, password)
        unlockedPassword = password
      } catch (again) {
        if (!/비밀번호/.test(String(again))) {
          clearPasswordPrompt()
          throw new Error(`${file.name}의 암호 방식은 지원하지 않습니다.`)
        }
      }
    }
    clearPasswordPrompt()
  }
  try {
    const total = doc.pageCount()
    for (let i = 0; i < total; i += 1) {
      say(`${file.name} ${i + 1}/${total}쪽`)
      const info = JSON.parse(doc.getPageInfo(i)) as { width: number; height: number }
      const canvas = document.createElement('canvas')
      doc.renderPageToCanvas(i, canvas, HANGUL_SCALE)
      const imageUrl = await canvasToPngUrl(canvas)
      canvas.width = 0
      canvas.height = 0
      onPage({
        id: crypto.randomUUID(),
        sourceName: file.name,
        imageUrl,
        width: Math.round(info.width * UNITS_PER_PX),
        height: Math.round(info.height * UNITS_PER_PX),
        docType: 'other',
        overlays: [],
        ...(unlockedPassword ? { sourcePassword: unlockedPassword } : {})
      })
    }
  } finally {
    doc.free()
  }
}

/** The Office engine runs on several threads, which browsers allow only on isolated pages. */
export const canConvertOffice = (): boolean => typeof SharedArrayBuffer === 'function' && globalThis.crossOriginIsolated

const FONTS = ['NanumGothic-Regular.ttf', 'NanumGothic-Bold.ttf', 'NanumMyeongjo-Regular.ttf']

/** Seconds allowed for starting the engine and for converting; longer each time, for slow phones and long documents. */
const LIMITS = [
  [12, 40],
  [25, 90],
  [60, 240],
  [90, 240]
]

/** Resolves undefined when time runs out. */
function within<T>(work: Promise<T>, seconds: number): Promise<T | undefined> {
  return Promise.race([work, new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), seconds * 1000))])
}

type Converter = import('@matbee/libreoffice-converter/browser').WorkerBrowserConverter

interface OfficePlugin {
  available: () => Promise<{ value: boolean }>
  write: (piece: { data: string; first: boolean }) => Promise<void>
  start: () => Promise<void>
  convert: (file: { name: string }) => Promise<{ path: string }>
  stop: () => Promise<void>
}
/** The engine as a process of the Android app (OfficePlugin.java). */
const native = registerPlugin<OfficePlugin>('Office')

let running: Converter | null = null
let idle = 0

/** Its own shutdown waits for an answer that a stopped engine never gives, so the worker is ended directly. */
export function closeOffice(): void {
  window.clearTimeout(idle)
  if (isApp) void native.stop().catch(() => undefined)
  ;(running as unknown as { worker: Worker | null } | null)?.worker?.terminate()
  running = null
}

async function startOffice(seconds: number, say: Say): Promise<Converter | null> {
  const { WorkerBrowserConverter } = await import('@matbee/libreoffice-converter/browser')
  const urls: string[] = []
  try {
    urls.push(URL.createObjectURL(await loadEngineFile('soffice.wasm', 'application/wasm', say)))
    urls.push(URL.createObjectURL(await loadEngineFile('soffice.data', 'application/octet-stream', say)))
    const fonts = await Promise.all(
      FONTS.map(async (filename) => ({ filename, data: new Uint8Array(await (await loadEngineFile(filename, 'font/ttf', say)).arrayBuffer()) }))
    )
    const rules = await loadEngineFile('korean.conf', 'text/xml', say)
    fonts.push({ filename: '../../fontconfig/conf.d/00-korean.conf', data: new Uint8Array(await rules.arrayBuffer()) })
    say('변환 준비 중')
    let stage = ''
    const converter = new WorkerBrowserConverter({
      sofficeJs: asset('soffice.js'),
      sofficeWorkerJs: asset('soffice.worker.js'),
      sofficeWasm: urls[0],
      sofficeData: urls[1],
      browserWorkerJs: asset('browser.worker.js'),
      fonts,
      onProgress: (progress) => (stage = progress.message)
    })
    running = converter
    if (await within(converter.initialize().then(() => true), seconds)) return converter
    console.warn(`office engine stopped while starting: ${stage}`)
    closeOffice()
    return null
  } finally {
    urls.forEach((url) => URL.revokeObjectURL(url))
  }
}

/** OfficePlugin.java ends a stuck engine itself; these seconds only guard against the unexpected. */
const APP_LIMIT = 400

async function convertInApp(file: File, say: Say): Promise<Blob | null> {
  for (let at = 0; at === 0 || at < file.size; at += PIECE) await native.write({ data: await base64(file.slice(at, at + PIECE)), first: at === 0 })
  say('변환 준비 중입니다. 처음에는 조금 걸립니다')
  if (!(await within(native.start().then(() => true), APP_LIMIT))) return null
  say(`${file.name} 바꾸는 중`)
  const result = await within(native.convert({ name: file.name }), APP_LIMIT)
  return result ? await (await fetch(Capacitor.convertFileSrc(result.path))).blob() : null
}

const asPdf = (data: BlobPart, file: File): File => new File([data], `${file.name.replace(/\.[^.]+$/, '')}.pdf`, { type: 'application/pdf' })

/** Returns the document as a PDF file, which then opens like any other PDF. */
export async function officeToPdf(file: File, say: Say): Promise<File> {
  if (isApp) return officeToPdfInApp(file, say)
  if (!canConvertOffice()) throw new Error('이 휴대폰에서는 Office 문서를 바꿀 수 없습니다. PDF로 저장한 뒤 열어 주세요.')
  window.clearTimeout(idle)
  const input = new Uint8Array(await file.arrayBuffer())
  try {
    // The engine now and then stops for good; a fresh one then works.
    for (const [startLimit, convertLimit] of LIMITS) {
      const converter = running ?? (await startOffice(startLimit, say))
      if (!converter) continue
      say(`${file.name} 바꾸는 중`)
      const result = await within(converter.convert(input.slice(), { outputFormat: 'pdf' }, file.name), convertLimit)
      if (!result) {
        console.warn('office engine stopped while converting')
        closeOffice()
        continue
      }
      // Kept briefly for the next file, then closed because it holds a lot of memory.
      idle = window.setTimeout(closeOffice, 60_000)
      return asPdf(new Uint8Array(result.data), file)
    }
  } catch (error) {
    if (error instanceof DownloadError) throw error
    console.warn('office conversion', error)
  }
  closeOffice()
  throw new Error(`${file.name} 파일을 바꾸지 못했습니다. 비밀번호가 있다면 풀고 다시 열어 주세요.`)
}

async function officeToPdfInApp(file: File, say: Say): Promise<File> {
  if (!(await native.available()).value) throw new Error('이 휴대폰에서는 Office 문서를 바꿀 수 없습니다. PDF로 저장한 뒤 열어 주세요.')
  window.clearTimeout(idle)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const pdf = await convertInApp(file, say)
      if (pdf) {
        idle = window.setTimeout(closeOffice, 60_000)
        return asPdf(pdf, file)
      }
      console.warn('office engine took too long')
    } catch (error) {
      console.warn('office conversion', error)
      // The engine itself refused the document; trying again would not help.
      if (/^failed /.test(String((error as Error)?.message))) break
    }
    await native.stop()
  }
  closeOffice()
  throw new Error(`${file.name} 파일을 바꾸지 못했습니다. 비밀번호가 있다면 풀고 다시 열어 주세요.`)
}
