import { createWorker, PSM, type Worker } from 'tesseract.js'
import type { OcrWord } from '../types'
import { correctPlaceWords } from './placeNames'
import { loadImage } from './images'
import { DEFAULT_ENGINE, recognizeGray, type WorkerLike } from './ocrEngine'
import { rgbaToGray, type GrayImage } from './ocrImage'

let worker: Worker | null = null
let loading: Promise<Worker> | null = null
let workerError: Error | null = null
let packedData = true

/** Android's packaging unpacks .gz files and drops the extension, so the app there has plain language data. */
export function useUnpackedOcrData(): void {
  packedData = false
}

const INIT_TIMEOUT_MS = 90_000
const RECOGNIZE_TIMEOUT_MS = 120_000

export type OcrProgressFn = (message: string) => void

let progressFn: OcrProgressFn | null = null

export function setOcrProgressHandler(handler: OcrProgressFn | null): void {
  progressFn = handler
}

function tessDirUrl(): string {
  const fromApi = window.api?.tessBaseUrl
  if (fromApi) return fromApi.endsWith('/') ? fromApi : `${fromApi}/`
  return new URL('tesseract/', document.baseURI).toString()
}

function ocrProgressLabel(status: string, progress: number): string {
  const pct = Number.isFinite(progress) ? Math.round(Math.max(0, Math.min(1, progress)) * 100) : 0
  if (status.includes('core') || status.includes('initializing tesseract')) {
    return pct ? `글자 인식 엔진 준비 중 ${pct}%` : '글자 인식 엔진 준비 중'
  }
  if (status.includes('language')) {
    return pct ? `글자 인식 데이터 불러오는 중 ${pct}%` : '글자 인식 데이터 불러오는 중'
  }
  if (status.includes('initializing api')) {
    return pct ? `글자 인식 준비 중 ${pct}%` : '글자 인식 준비 중'
  }
  if (status.includes('recognizing')) {
    return pct ? `글자 인식 중 ${pct}%` : '글자 인식 중'
  }
  return pct ? `글자 인식 중 ${pct}%` : '글자 인식 중'
}

function reportProgress(status: string, progress: number): void {
  progressFn?.(ocrProgressLabel(status, progress))
}

function asError(error: unknown, fallback: string): Error {
  if (error instanceof Error && error.message.trim()) return error
  const text = typeof error === 'string' && error.trim() ? error : fallback
  return new Error(text)
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer = 0
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(message)), ms)
      })
    ])
  } finally {
    window.clearTimeout(timer)
  }
}

async function getWorker(): Promise<Worker> {
  if (worker) return worker
  if (workerError) throw workerError
  if (!loading) {
    const tessDir = tessDirUrl()
    loading = (async () => {
      let settled = false
      const created = await withTimeout(
        new Promise<Worker>((resolve, reject) => {
          const fail = (error: unknown): void => {
            if (settled) return
            settled = true
            reject(asError(error, '글자 인식 엔진을 시작하지 못했습니다.'))
          }
          void createWorker('kor+eng', 1, {
            workerPath: `${tessDir}worker.min.js`,
            corePath: tessDir,
            langPath: tessDir.replace(/\/$/, ''),
            cacheMethod: 'none',
            gzip: packedData,
            workerBlobURL: false,
            legacyCore: false,
            legacyLang: false,
            logger: (message) => reportProgress(message.status, message.progress),
            errorHandler: fail
          }).then((next) => {
            if (settled) {
              void next.terminate()
              return
            }
            settled = true
            resolve(next)
          }, fail)
        }),
        INIT_TIMEOUT_MS,
        '글자 인식 엔진이 응답하지 않습니다.'
      )
      await created.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_COLUMN,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
        tessedit_do_invert: '0'
      })
      worker = created
      workerError = null
      return created
    })().catch((error) => {
      loading = null
      worker = null
      workerError = asError(error, '글자 인식 엔진을 시작하지 못했습니다.')
      throw workerError
    })
  }
  return loading
}

async function imageToGray(imageUrl: string): Promise<{ gray: GrayImage; srcW: number; srcH: number }> {
  const image = await loadImage(imageUrl)
  const srcW = Math.max(1, image.naturalWidth)
  const srcH = Math.max(1, image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = srcW
  canvas.height = srcH
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, srcW, srcH)
  ctx.drawImage(image, 0, 0)
  const pixels = ctx.getImageData(0, 0, srcW, srcH)
  return { gray: rgbaToGray({ width: srcW, height: srcH, data: pixels.data }), srcW, srcH }
}

function scaleWords(words: OcrWord[], sx: number, sy: number): OcrWord[] {
  if (sx === 1 && sy === 1) return words
  return words.map((word) => ({
    ...word,
    x: word.x * sx,
    y: word.y * sy,
    width: Math.max(2, word.width * sx),
    height: Math.max(4, word.height * sy),
    line: word.line
  }))
}

/** The page raster goes to Windows OCR whole (300 DPI A4 is 3508); main reads the first pass smaller. */
const WIN_MAX_EDGE = 4400

async function canvasToPng(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('페이지 이미지를 만들지 못했습니다.')
  return blob.arrayBuffer()
}

function jpegNeedsOrientationFix(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
  let i = 2
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]
    if (marker === 0xda || marker === 0xd9) return false
    const len = (bytes[i + 2] << 8) | bytes[i + 3]
    if (len < 2 || i + 2 + len > bytes.length) return false
    if (
      marker === 0xe1 &&
      len >= 16 &&
      bytes[i + 4] === 0x45 && // E
      bytes[i + 5] === 0x78 && // x
      bytes[i + 6] === 0x69 && // i
      bytes[i + 7] === 0x66 && // f
      bytes[i + 8] === 0x00 &&
      bytes[i + 9] === 0x00
    ) {
      const tiff = i + 10
      const end = i + 2 + len
      const le = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49
      const be = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d
      if (!le && !be) return true
      const u16 = (off: number): number => (le ? bytes[off] | (bytes[off + 1] << 8) : (bytes[off] << 8) | bytes[off + 1])
      const u32 = (off: number): number =>
        le
          ? (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0
          : ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0
      const ifd = tiff + u32(tiff + 4)
      if (ifd + 2 > end) return false
      const count = u16(ifd)
      for (let e = 0; e < count; e += 1) {
        const entry = ifd + 2 + e * 12
        if (entry + 12 > end) break
        if (u16(entry) === 0x0112) {
          const orient = u16(entry + 8)
          return orient >= 2 && orient <= 8
        }
      }
      return false
    }
    i += 2 + len
  }
  return false
}

async function directOcrBytes(imageUrl: string): Promise<ArrayBuffer | null> {
  try {
    const blob = await (await fetch(imageUrl)).blob()
    if (blob.type !== 'image/png' && blob.type !== 'image/jpeg') return null
    const buf = await blob.arrayBuffer()
    if (blob.type === 'image/jpeg' && jpegNeedsOrientationFix(new Uint8Array(buf))) return null
    return buf
  } catch {
    return null
  }
}

async function recognizeWithWindowsPage(
  imageUrl: string,
  pageSize?: { width: number; height: number }
): Promise<{ text: string; words: OcrWord[]; source: 'win' } | null> {
  const recognize = window.api?.recognizeWindows
  if (!recognize) return null
  const image = await loadImage(imageUrl)
  const srcW = Math.max(1, image.naturalWidth)
  const srcH = Math.max(1, image.naturalHeight)
  const pageAspect = pageSize ? pageSize.width / Math.max(1, pageSize.height) : srcW / srcH
  const imageAspect = srcW / srcH
  const aspectMatches = Math.abs(pageAspect - imageAspect) < 0.02
  const pageW = Math.max(1, aspectMatches ? (pageSize?.width ?? srcW) : srcW)
  const pageH = Math.max(1, aspectMatches ? (pageSize?.height ?? srcH) : srcH)
  const edge = Math.max(srcW, srcH)
  const scale = edge > WIN_MAX_EDGE ? WIN_MAX_EDGE / edge : 1
  const pngW = Math.max(1, Math.round(srcW * scale))
  const pngH = Math.max(1, Math.round(srcH * scale))
  let payload = scale === 1 ? await directOcrBytes(imageUrl) : null
  if (!payload) {
    const canvas = document.createElement('canvas')
    canvas.width = pngW
    canvas.height = pngH
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return null
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, pngW, pngH)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, pngW, pngH)
    payload = await canvasToPng(canvas)
  }
  const result = await withTimeout(recognize(payload), 30_000, 'Windows 글자 인식이 응답하지 않습니다.')
  if (!result || result.words.length < 2) return null
  const words = scaleWords(
    result.words.map((word) => ({
      text: word.text,
      x: word.x,
      y: word.y,
      width: word.width,
      height: word.height,
      line: word.line
    })),
    pageW / pngW,
    pageH / pngH
  )
  const corrected = correctPlaceWords(words)
  const text = corrected.map((word) => word.text).join(' ') || result.text.trim()
  return { text, words: corrected, source: 'win' }
}

export async function recognizePage(
  imageUrl: string,
  pageSize?: { width: number; height: number }
): Promise<{ text: string; words: OcrWord[]; source: 'win' | 'tess' }> {
  reportProgress('recognizing text', 0)
  try {
    const win = await recognizeWithWindowsPage(imageUrl, pageSize)
    if (win) {
      reportProgress('recognizing text', 1)
      return win
    }
  } catch {
    // Windows OCR is optional. Tesseract still reads the page.
  }
  const ocr = await getWorker()
  const loaded = await imageToGray(imageUrl)
  const pageW = Math.max(1, pageSize?.width ?? loaded.srcW)
  const pageH = Math.max(1, pageSize?.height ?? loaded.srcH)
  const result = await withTimeout(
    recognizeGray(ocr as unknown as WorkerLike, loaded.gray, {
      ...DEFAULT_ENGINE,
      psm: 4,
      fallbackPsms: [6, 3]
    }),
    RECOGNIZE_TIMEOUT_MS,
    '글자 인식이 너무 오래 걸려 중단했습니다.'
  )
  reportProgress('recognizing text', 1)
  const words = correctPlaceWords(scaleWords(result.words, pageW / loaded.srcW, pageH / loaded.srcH))
  if (words.length === 0 && result.text.trim()) {
    const raw = result.text.trim()
    const fixed = correctPlaceWords([
      {
        text: raw,
        x: 0,
        y: 0,
        width: Math.max(4, pageW),
        height: Math.max(8, pageH),
        space: true
      }
    ])
    return {
      text: fixed.map((word) => word.text).join(' ') || raw,
      source: 'tess',
      words: fixed
    }
  }
  return { text: words.map((word) => word.text).join(' ') || result.text, words, source: 'tess' }
}

/**
 * High-magnification OCR on a user-selected rectangle (useful for faint table cells or low-res areas).
 */
export async function recognizeRegion(
  imageUrl: string,
  pageSize: { width: number; height: number },
  box: { x: number; y: number; width: number; height: number },
  masks: { x: number; y: number; width: number; height: number }[] = []
): Promise<string> {
  const image = await loadImage(imageUrl)
  const sx = image.naturalWidth / Math.max(1, pageSize.width)
  const sy = image.naturalHeight / Math.max(1, pageSize.height)
  const cx = Math.max(0, Math.floor(box.x * sx))
  const cy = Math.max(0, Math.floor(box.y * sy))
  const cw = Math.max(1, Math.min(image.naturalWidth - cx, Math.ceil(box.width * sx)))
  const ch = Math.max(1, Math.min(image.naturalHeight - cy, Math.ceil(box.height * sy)))
  if (cw < 4 || ch < 4) return ''

  // Upscale small crops so thin strokes reach ~30px height and pad with white border (Windows OCR needs margin).
  const minDim = Math.min(cw, ch)
  const zoom = minDim < 80 ? Math.min(3, 180 / Math.max(12, minDim)) : minDim < 200 ? 1.8 : 1.25
  const outW = Math.min(2600, Math.max(16, Math.round(cw * zoom)))
  const outH = Math.min(2600, Math.max(16, Math.round(ch * zoom)))
  const pad = 32
  const canvas = document.createElement('canvas')
  canvas.width = outW + pad * 2
  canvas.height = outH + pad * 2
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return ''
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, cx, cy, cw, ch, pad, pad, outW, outH)
  // Masked areas are blanked so their text cannot be read back from the original image.
  for (const mask of masks) {
    ctx.fillRect(
      pad + ((mask.x * sx - cx) * outW) / cw,
      pad + ((mask.y * sy - cy) * outH) / ch,
      (mask.width * sx * outW) / cw,
      (mask.height * sy * outH) / ch
    )
  }

  const recognize = window.api?.recognizeWindows
  if (recognize) {
    try {
      const png = await canvasToPng(canvas)
      const result = await withTimeout(recognize(png), 20_000, '영역 글자 인식이 응답하지 않습니다.')
      if (result && result.words.length > 0) {
        const corrected = correctPlaceWords(
          result.words.map((w) => ({ text: w.text, x: w.x, y: w.y, width: w.width, height: w.height, line: w.line }))
        )
        const lines: string[] = []
        let currentLine = -1
        for (const word of corrected) {
          const ln = word.line ?? 0
          if (ln !== currentLine) {
            lines.push(word.text)
            currentLine = ln
          } else {
            lines[lines.length - 1] += word.space === false ? word.text : ` ${word.text}`
          }
        }
        return lines.join('\n').trim()
      }
    } catch {
      /* fallback to Tesseract */
    }
  }
  try {
    const ocr = await getWorker()
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const gray = rgbaToGray({ width: canvas.width, height: canvas.height, data: pixels.data })
    const res = await recognizeGray(ocr as unknown as WorkerLike, gray, { ...DEFAULT_ENGINE, psm: 6, fallbackPsms: [4, 7] })
    return res.text.trim()
  } catch {
    return ''
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
