import { PDFDocument } from 'pdf-lib'
import type { PageItem, TextOverlay } from '../types'
import { loadImage } from './images'
import { baselineOffset, fontStack, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from './textMetrics'

export const MAX_PDF_BYTES = 20 * 1024 * 1024

const IMAGE_QUALITY = 0.72
const IMAGE_MAX_EDGE = 1400
const QUALITY_HIGH = 0.92
const QUALITY_MIN = 0.2
const EDGE_STEPS = [2000, 1600, 1200, 900, 700, 600]

export type ImageSaveFormat = 'jpeg' | 'png'

export interface PdfExportResult {
  data: ArrayBuffer
  bytes: number
  withinLimit: boolean
}

function canvasFont(overlay: TextOverlay, scale: number): string {
  const size = Math.max(8, overlay.fontSize * scale)
  const weight = overlay.bold ? 'bold' : 'normal'
  return `${weight} ${size}px ${fontStack(overlay.fontFamily)}`
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.replace(/\r\n/g, '\n').split('\n')) {
    if (!paragraph) {
      lines.push('')
      continue
    }
    let current = ''
    for (const char of paragraph) {
      const trial = current + char
      if (current && ctx.measureText(trial).width > maxWidth) {
        lines.push(current)
        current = char
      } else {
        current = trial
      }
    }
    if (current) lines.push(current)
  }
  return lines
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('이미지를 만들지 못했습니다.'))
        else resolve(blob)
      },
      mime,
      quality
    )
  })
}

async function fontsReady(page: PageItem): Promise<void> {
  const fonts = document.fonts
  if (!fonts) return
  const texts = page.overlays.filter((overlay): overlay is TextOverlay => overlay.type === 'text' && Boolean(overlay.text.trim()))
  await Promise.all(texts.map((overlay) => fonts.load(canvasFont(overlay, 1), overlay.text).catch(() => [])))
  await fonts.ready
}

async function renderPageCanvas(page: PageItem, maxEdge: number): Promise<HTMLCanvasElement> {
  await fontsReady(page)
  const image = await loadImage(page.imageUrl)
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')

  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, width, height)

  const ox = width / Math.max(1, page.width)
  const oy = height / Math.max(1, page.height)

  for (const overlay of page.overlays) {
    const x = overlay.x * ox
    const y = overlay.y * oy
    const w = overlay.width * ox
    const h = overlay.height * oy

    if (overlay.type === 'erase') {
      ctx.fillStyle = overlay.color || '#ffffff'
      const bleedX = 0.8 * ox
      const bleedY = 0.8 * oy
      ctx.fillRect(x - bleedX, y - bleedY, w + bleedX * 2, h + bleedY * 2)
      continue
    }

    if (overlay.type === 'text') {
      if (!overlay.text.trim()) continue
      if (overlay.fillBg) {
        ctx.fillStyle = '#fff'
        ctx.fillRect(x, y, w, h)
      }
      const fontSize = Math.max(8, overlay.fontSize * ox)
      ctx.fillStyle = overlay.color
      ctx.font = canvasFont(overlay, ox)
      ctx.textBaseline = 'alphabetic'
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      const padX = TEXT_PAD_X * ox
      const padY = TEXT_PAD_Y * oy
      const maxWidth = Math.max(8, w - padX * 2)
      const lineHeight = fontSize * TEXT_LINE_HEIGHT
      const baseline = baselineOffset(fontSize, overlay.fontFamily, overlay.bold)
      const lines = wrapCanvasText(ctx, overlay.text, maxWidth)
      for (const [index, line] of lines.entries()) {
        ctx.fillText(line, x + padX, y + padY + baseline + index * lineHeight)
      }
      ctx.restore()
    } else {
      const stamp = await loadImage(overlay.dataUrl)
      ctx.drawImage(stamp, x, y, w, h)
    }
  }

  return canvas
}

async function flattenPage(
  page: PageItem,
  quality: number,
  maxEdge: number,
  format: ImageSaveFormat = 'jpeg'
): Promise<Blob> {
  const canvas = await renderPageCanvas(page, maxEdge)
  if (format === 'png') return canvasToBlob(canvas, 'image/png')
  return canvasToBlob(canvas, 'image/jpeg', quality)
}

function copyPdfBytes(saved: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(saved.byteLength)
  copy.set(saved)
  return copy.buffer
}

async function pdfFromCanvases(canvases: HTMLCanvasElement[], quality: number): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create()
  for (const canvas of canvases) {
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const image = await pdf.embedJpg(bytes)
    const pdfPage = pdf.addPage([image.width, image.height])
    pdfPage.drawImage(image, {
      x: 0,
      y: 0,
      width: image.width,
      height: image.height
    })
  }
  const saved = await pdf.save()
  return copyPdfBytes(saved)
}

function asResult(data: ArrayBuffer): PdfExportResult {
  const bytes = data.byteLength
  return { data, bytes, withinLimit: bytes <= MAX_PDF_BYTES }
}

function smallerResult(current: PdfExportResult | null, next: PdfExportResult): PdfExportResult {
  if (!current || next.bytes < current.bytes) return next
  return current
}

export function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

export function fileStem(name: string): string {
  const base = name.trim().replace(/\.[^.]+$/, '')
  return base || '페이지'
}

export async function pagesToPdf(
  pages: PageItem[],
  onProgress?: (message: string) => void
): Promise<PdfExportResult> {
  let smallest: PdfExportResult | null = null

  for (const [edgeIndex, maxEdge] of EDGE_STEPS.entries()) {
    onProgress?.(edgeIndex === 0 ? 'PDF를 만드는 중' : '용량을 20MB 이하로 맞추는 중')

    const canvases: HTMLCanvasElement[] = []
    for (const page of pages) canvases.push(await renderPageCanvas(page, maxEdge))

    const high = asResult(await pdfFromCanvases(canvases, QUALITY_HIGH))
    smallest = smallerResult(smallest, high)
    if (high.withinLimit) return high

    const low = asResult(await pdfFromCanvases(canvases, QUALITY_MIN))
    smallest = smallerResult(smallest, low)
    if (!low.withinLimit) continue

    let lo = QUALITY_MIN
    let hi = QUALITY_HIGH
    let bestFit = low
    for (let i = 0; i < 6; i++) {
      const mid = Math.round(((lo + hi) / 2) * 100) / 100
      if (mid <= lo + 0.01 || mid >= hi - 0.01) break
      onProgress?.('용량을 20MB 이하로 맞추는 중')
      const trial = asResult(await pdfFromCanvases(canvases, mid))
      if (trial.withinLimit) {
        bestFit = trial
        lo = mid
      } else {
        smallest = smallerResult(smallest, trial)
        hi = mid
      }
    }
    return bestFit
  }

  return smallest ?? { data: new ArrayBuffer(0), bytes: 0, withinLimit: true }
}

export async function pagesToImages(
  pages: PageItem[],
  format: ImageSaveFormat = 'jpeg'
): Promise<{ name: string; data: ArrayBuffer }[]> {
  const ext = format === 'png' ? '.png' : '.jpg'
  const files: { name: string; data: ArrayBuffer }[] = []
  const pad = String(pages.length).length

  for (const [index, page] of pages.entries()) {
    const blob = await flattenPage(page, IMAGE_QUALITY, IMAGE_MAX_EDGE, format)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const data = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(data).set(bytes)
    const name =
      pages.length === 1
        ? `${fileStem(page.sourceName)}${ext}`
        : `${fileStem(page.sourceName)}-${String(index + 1).padStart(pad, '0')}${ext}`
    files.push({ name, data })
  }

  return files
}
