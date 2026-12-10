import { createWorker, PSM, type Worker } from 'tesseract.js'
import type { OcrWord } from '../types'
import { correctPlaceWords } from './placeNames'
import { loadImage } from './images'
import { DEFAULT_ENGINE, recognizeGray } from './ocrEngine'
import { rgbaToGray, type GrayImage } from './ocrImage'

let worker: Worker | null = null
let loading: Promise<Worker> | null = null
let workerError: Error | null = null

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
            gzip: true,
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

const WIN_MAX_EDGE = 2800

async function canvasToPng(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('페이지 이미지를 만들지 못했습니다.')
  return blob.arrayBuffer()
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
  const canvas = document.createElement('canvas')
  canvas.width = pngW
  canvas.height = pngH
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, pngW, pngH)
  ctx.drawImage(image, 0, 0, pngW, pngH)
  const png = await canvasToPng(canvas)
  const result = await withTimeout(recognize(png), 30_000, 'Windows 글자 인식이 응답하지 않습니다.')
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
    recognizeGray(ocr, loaded.gray, {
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
