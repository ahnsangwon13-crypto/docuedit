import { getDocument, GlobalWorkerOptions, PasswordResponses } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { canvasToPngUrl } from './images'
import { askPdfPassword, clearPasswordPrompt } from './passwordPrompt'

const PDF_LOGICAL_SCALE = 2
const MAX_RENDER_EDGE = 8192
const MAX_RENDER_PIXELS = 12 * 1024 * 1024

function pdfOutputScale(logicalW: number, logicalH: number): number {
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const availW = Math.max(window.innerWidth || 0, window.screen?.availWidth || 0, 1280)
  const availH = Math.max(window.innerHeight || 0, window.screen?.availHeight || 0, 800)
  const stageW = Math.max(320, availW - 220)
  const stageH = Math.max(320, availH - 100)
  const fit = Math.min(stageW / Math.max(1, logicalW), stageH / Math.max(1, logicalH))
  let scale = Math.max(dpr, fit * dpr * 1.25)
  const edge = Math.max(logicalW * scale, logicalH * scale)
  if (edge > MAX_RENDER_EDGE) scale *= MAX_RENDER_EDGE / edge
  const pixels = logicalW * scale * logicalH * scale
  if (pixels > MAX_RENDER_PIXELS) scale *= Math.sqrt(MAX_RENDER_PIXELS / pixels)
  return Math.max(1, scale)
}

export class PdfPasswordCancelled extends Error {
  readonly fileName: string

  constructor(fileName: string) {
    super(`${fileName} 비밀번호 입력이 취소되었습니다.`)
    this.name = 'PdfPasswordCancelled'
    this.fileName = fileName
  }
}

async function destroyLoadingTask(task: { destroy: () => Promise<void> } | null | undefined): Promise<void> {
  if (!task) return
  try {
    await task.destroy()
  } catch {
    /* worker already gone */
  }
}

function assetUrl(path: string): string {
  return new URL(path, document.baseURI).toString()
}

function pdfjsAsset(kind: 'cmaps' | 'standard_fonts' | 'wasm' | 'iccs'): string {
  return `docuedit://pdfjs/${kind}/`
}

GlobalWorkerOptions.workerSrc = assetUrl('pdf.worker.min.mjs')

export interface PdfPageImage {
  url: string
  width: number
  height: number
}

function canvasFits(width: number, height: number): boolean {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.width === width && canvas.height === height && width > 0 && height > 0
}

type RenderablePage = {
  getViewport: (params: { scale: number }) => { width: number; height: number }
  render: (params: {
    canvas: HTMLCanvasElement
    viewport: { width: number; height: number }
    intent: string
  }) => { promise: Promise<void> }
}

async function renderPageToCanvas(
  page: RenderablePage,
  logicalWidth: number,
  logicalHeight: number
): Promise<HTMLCanvasElement> {
  let scale = pdfOutputScale(logicalWidth, logicalHeight)
  let lastError: unknown = null
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const viewport = page.getViewport({ scale: PDF_LOGICAL_SCALE * scale })
    const width = Math.max(1, Math.floor(viewport.width))
    const height = Math.max(1, Math.floor(viewport.height))
    if (!canvasFits(width, height)) {
      scale *= 0.6
      continue
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    try {
      await page.render({ canvas, viewport, intent: 'display' }).promise
      return canvas
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? error.message : ''
      if (!/canvas|size|context/i.test(message) || attempt === 3) throw error
      scale *= 0.6
    }
  }
  throw lastError instanceof Error ? lastError : new Error('PDF 페이지를 그리지 못했습니다.')
}

export async function pdfFileToPages(
  file: File,
  onPage?: (current: number, total: number) => void
): Promise<PdfPageImage[]> {
  const data = new Uint8Array(await file.arrayBuffer())
  if (data.byteLength < 5) {
    throw new Error(`${file.name} PDF 파일이 비어 있습니다.`)
  }
  const header = String.fromCharCode(data[0], data[1], data[2], data[3], data[4])
  if (!header.startsWith('%PDF')) {
    throw new Error(`${file.name}은 PDF 형식이 아닙니다.`)
  }

  const loadingTask = getDocument({
    data,
    cMapUrl: pdfjsAsset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: pdfjsAsset('standard_fonts'),
    wasmUrl: pdfjsAsset('wasm'),
    iccUrl: pdfjsAsset('iccs'),
    useSystemFonts: true,
    disableFontFace: false,
    useWasm: true,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true
  })

  let cancelled = false
  loadingTask.onPassword = (
    updatePassword: (password: string | Error) => void,
    reason: number
  ) => {
    void askPdfPassword(file.name, reason === PasswordResponses.INCORRECT_PASSWORD).then((password) => {
      if (password === null) {
        cancelled = true
        updatePassword(new Error('cancelled'))
        return
      }
      updatePassword(password)
    })
  }

  let pdf: Awaited<typeof loadingTask.promise> | null = null
  try {
    pdf = await loadingTask.promise
    clearPasswordPrompt()

    const pages: PdfPageImage[] = []

    for (let i = 1; i <= pdf.numPages; i += 1) {
      onPage?.(i, pdf.numPages)
      const page = await pdf.getPage(i)
      const logical = page.getViewport({ scale: PDF_LOGICAL_SCALE })
      const canvas = await renderPageToCanvas(page as unknown as RenderablePage, logical.width, logical.height)
      const url = await canvasToPngUrl(canvas)
      pages.push({ url, width: canvas.width, height: canvas.height })
    }

    await pdf.destroy()
    return pages
  } catch (error) {
    clearPasswordPrompt()
    if (pdf) {
      await destroyLoadingTask(pdf)
    } else {
      await destroyLoadingTask(loadingTask)
    }
    if (cancelled) {
      throw new PdfPasswordCancelled(file.name)
    }
    const detail = error instanceof Error ? error.message : '알 수 없는 오류'
    throw new Error(`${file.name} PDF를 열지 못했습니다. ${detail}`)
  }
}
