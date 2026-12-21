import { degrees, PDFDocument, rgb, type PDFImage, type PDFPage, type RGB, type Rotation } from 'pdf-lib'
import type { PageItem, TextOverlay } from '../types'
import { loadImage } from './images'
import { pdfPageSource, type PdfSource } from './pdfSource'
import { baselineOffset, fontStack, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from './textMetrics'

export const MAX_PDF_BYTES = 20 * 1024 * 1024

const IMAGE_QUALITY = 0.92
const IMAGE_MAX_EDGE = 4400
const QUALITY_HIGH = 0.92
const QUALITY_MIN = 0.2
const QUALITY_FLOOR = 0.7
/** First step keeps the page raster as it is (300 DPI A4 is 3508); later steps only to fit MAX_PDF_BYTES. */
const EDGE_STEPS = [4400, 3000, 2400, 2000, 1600, 1200, 900, 700, 600]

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

export async function renderPageCanvas(page: PageItem, maxEdge: number): Promise<HTMLCanvasElement> {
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
      const bleedX = overlay.mask ? 0 : 0.8 * ox
      const bleedY = overlay.mask ? 0 : 0.8 * oy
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
      const align = overlay.align ?? 'left'
      for (const [index, line] of lines.entries()) {
        let tx = x + padX
        if (align === 'center' || align === 'right') {
          const lineW = ctx.measureText(line).width
          const extra = Math.max(0, maxWidth - lineW)
          tx += align === 'center' ? extra / 2 : extra
        }
        ctx.fillText(line, tx, y + padY + baseline + index * lineHeight)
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

/** Page coordinates are PDF points times 2 (see pdf.ts), so a reopened save keeps the same coordinates. */
const POINTS_PER_PAGE_UNIT = 0.5

/** Pages are drawn one at a time so a long document never holds every full-resolution page at once. */
async function pdfFromPages(pages: PageItem[], maxEdge: number, quality: number): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create()
  for (const page of pages) {
    const canvas = await renderPageCanvas(page, maxEdge)
    const blob = await canvasToBlob(canvas, 'image/jpeg', quality)
    canvas.width = 0
    canvas.height = 0
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const image = await pdf.embedJpg(bytes)
    const width = Math.max(1, page.width * POINTS_PER_PAGE_UNIT)
    const height = Math.max(1, page.height * POINTS_PER_PAGE_UNIT)
    const pdfPage = pdf.addPage([width, height])
    pdfPage.drawImage(image, { x: 0, y: 0, width, height })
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

type QuarterTurn = 0 | 90 | 180 | 270

interface PdfBox {
  x: number
  y: number
  width: number
  height: number
}

interface MappedPdfRect {
  x: number
  y: number
  width: number
  height: number
  rotate: Rotation
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(0, Math.min(1, value))
}

function parseCssColor(raw?: string): RGB {
  if (!raw) return rgb(1, 1, 1)
  const text = raw.trim().toLowerCase()
  if (!text || text === 'white') return rgb(1, 1, 1)
  if (text === 'black') return rgb(0, 0, 0)

  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/)
  if (hex) {
    const digits = hex[1]
    if (digits.length === 3) {
      const r = parseInt(digits[0] + digits[0], 16) / 255
      const g = parseInt(digits[1] + digits[1], 16) / 255
      const b = parseInt(digits[2] + digits[2], 16) / 255
      return rgb(r, g, b)
    }
    const r = parseInt(digits.slice(0, 2), 16) / 255
    const g = parseInt(digits.slice(2, 4), 16) / 255
    const b = parseInt(digits.slice(4, 6), 16) / 255
    return rgb(r, g, b)
  }

  const func = text.match(/^rgba?\(\s*([+-]?\d*\.?\d+)\s*[,\s]\s*([+-]?\d*\.?\d+)\s*[,\s]\s*([+-]?\d*\.?\d+)/)
  if (func) {
    return rgb(
      clamp01(Number(func[1]) / 255),
      clamp01(Number(func[2]) / 255),
      clamp01(Number(func[3]) / 255)
    )
  }

  return rgb(1, 1, 1)
}

function normalizeQuarterTurn(angle: number): QuarterTurn | null {
  if (!Number.isFinite(angle)) return null
  const norm = ((angle % 360) + 360) % 360
  if (norm === 0 || norm === 90 || norm === 180 || norm === 270) return norm
  return null
}

function getVisiblePdfBox(pdfPage: PDFPage): PdfBox | null {
  const media = pdfPage.getMediaBox()
  const crop = pdfPage.getCropBox()
  const valid = (box: PdfBox | undefined): box is PdfBox =>
    Boolean(
      box &&
        Number.isFinite(box.x) &&
        Number.isFinite(box.y) &&
        Number.isFinite(box.width) &&
        Number.isFinite(box.height) &&
        box.width > 0 &&
        box.height > 0
    )
  if (!valid(media)) return valid(crop) ? crop : null
  if (!valid(crop)) return media
  const x1 = Math.max(media.x, crop.x)
  const y1 = Math.max(media.y, crop.y)
  const x2 = Math.min(media.x + media.width, crop.x + crop.width)
  const y2 = Math.min(media.y + media.height, crop.y + crop.height)
  if (x2 <= x1 || y2 <= y1) return media
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

/**
 * Maps a top-left visual rect in DocuEdit page coordinates onto unrotated PDF user space
 * so that once the viewer applies the page's clockwise `/Rotate`, the drawn rectangle or image
 * lands in the exact visual position and upright orientation.
 */
function mapVisualRectToPdf(
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  pageWidth: number,
  pageHeight: number,
  box: PdfBox,
  totalRot: QuarterTurn
): MappedPdfRect {
  const viewW = totalRot === 90 || totalRot === 270 ? box.height : box.width
  const viewH = totalRot === 90 || totalRot === 270 ? box.width : box.height
  const sx = viewW / Math.max(1, pageWidth)
  const sy = viewH / Math.max(1, pageHeight)
  const u = rx * sx
  const v = ry * sy
  const w = rw * sx
  const h = rh * sy

  if (totalRot === 90) {
    return { x: box.x + v + h, y: box.y + u, width: w, height: h, rotate: degrees(90) }
  }
  if (totalRot === 180) {
    return { x: box.x + box.width - u, y: box.y + v + h, width: w, height: h, rotate: degrees(180) }
  }
  if (totalRot === 270) {
    return { x: box.x + box.width - v - h, y: box.y + box.height - u, width: w, height: h, rotate: degrees(270) }
  }
  return { x: box.x + u, y: box.y + box.height - v - h, width: w, height: h, rotate: degrees(0) }
}

async function embedDataUrlImage(
  out: PDFDocument,
  dataUrl: string,
  cache: Map<string, PDFImage>
): Promise<PDFImage> {
  const cached = cache.get(dataUrl)
  if (cached) return cached

  const res = await fetch(dataUrl)
  const bytes = new Uint8Array(await res.arrayBuffer())
  let embedded: PDFImage
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    embedded = await out.embedPng(bytes)
  } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    embedded = await out.embedJpg(bytes)
  } else {
    const img = await loadImage(dataUrl)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, img.naturalWidth)
    canvas.height = Math.max(1, img.naturalHeight)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await canvasToBlob(canvas, 'image/png')
    canvas.width = 0
    canvas.height = 0
    embedded = await out.embedPng(new Uint8Array(await blob.arrayBuffer()))
  }

  cache.set(dataUrl, embedded)
  return embedded
}

async function renderTextOverlayPng(overlay: TextOverlay): Promise<Uint8Array | null> {
  if (!overlay.text.trim()) return null
  const rawW = Math.max(1, overlay.width)
  const rawH = Math.max(1, overlay.height)
  const scale = Math.min(4, 4096 / Math.max(rawW, rawH))
  const width = Math.max(1, Math.round(rawW * scale))
  const height = Math.max(1, Math.round(rawH * scale))
  const ox = width / rawW
  const oy = height / rawH

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')

  if (overlay.fillBg) {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
  }

  const fontSize = Math.max(8, overlay.fontSize * ox)
  ctx.fillStyle = overlay.color
  ctx.font = canvasFont(overlay, ox)
  ctx.textBaseline = 'alphabetic'
  const padX = TEXT_PAD_X * ox
  const padY = TEXT_PAD_Y * oy
  const maxWidth = Math.max(8, width - padX * 2)
  const lineHeight = fontSize * TEXT_LINE_HEIGHT
  const baseline = baselineOffset(fontSize, overlay.fontFamily, overlay.bold)
  const lines = wrapCanvasText(ctx, overlay.text, maxWidth)
  const align = overlay.align ?? 'left'
  for (const [index, line] of lines.entries()) {
    let tx = padX
    if (align === 'center' || align === 'right') {
      const lineW = ctx.measureText(line).width
      const extra = Math.max(0, maxWidth - lineW)
      tx += align === 'center' ? extra / 2 : extra
    }
    ctx.fillText(line, tx, padY + baseline + index * lineHeight)
  }

  const blob = await canvasToBlob(canvas, 'image/png')
  canvas.width = 0
  canvas.height = 0
  return new Uint8Array(await blob.arrayBuffer())
}

async function drawOverlaysOnPdfPage(
  out: PDFDocument,
  pdfPage: PDFPage,
  page: PageItem,
  totalRot: QuarterTurn,
  imageCache: Map<string, PDFImage>
): Promise<boolean> {
  const box = getVisiblePdfBox(pdfPage)
  if (!box) return false
  const viewW = totalRot === 90 || totalRot === 270 ? box.height : box.width
  const viewH = totalRot === 90 || totalRot === 270 ? box.width : box.height
  const pageAspect = Math.max(1, page.width) / Math.max(1, page.height)
  const pdfAspect = viewW / viewH
  if (Math.abs(pageAspect - pdfAspect) / pdfAspect > 0.05) return false

  if (page.overlays.some((overlay) => overlay.type === 'text' && Boolean(overlay.text.trim()))) {
    await fontsReady(page)
  }

  for (const overlay of page.overlays) {
    if (overlay.type === 'erase') {
      const bleed = overlay.mask ? 0 : 0.8
      const rect = mapVisualRectToPdf(
        overlay.x - bleed,
        overlay.y - bleed,
        overlay.width + bleed * 2,
        overlay.height + bleed * 2,
        page.width,
        page.height,
        box,
        totalRot
      )
      pdfPage.drawRectangle({
        ...rect,
        color: parseCssColor(overlay.color || '#ffffff')
      })
      continue
    }

    if (overlay.type === 'text') {
      const pngBytes = await renderTextOverlayPng(overlay)
      if (!pngBytes) continue
      const embedded = await out.embedPng(pngBytes)
      const rect = mapVisualRectToPdf(
        overlay.x,
        overlay.y,
        overlay.width,
        overlay.height,
        page.width,
        page.height,
        box,
        totalRot
      )
      pdfPage.drawImage(embedded, rect)
      continue
    }

    const embedded = await embedDataUrlImage(out, overlay.dataUrl, imageCache)
    const rect = mapVisualRectToPdf(
      overlay.x,
      overlay.y,
      overlay.width,
      overlay.height,
      page.width,
      page.height,
      box,
      totalRot
    )
    pdfPage.drawImage(embedded, rect)
  }

  return true
}

/**
 * Preserves original PDF vector pages (keeping vectors, fonts, searchable text and tiny file sizes)
 * for both untouched and edited PDF-origin pages by drawing overlays directly onto copied PDF pages.
 * Falls back cleanly to full-page rasterization for image-origin pages, encrypted/unusual source PDFs,
 * or when the combined result exceeds MAX_PDF_BYTES.
 */
async function tryHybridPdf(pages: PageItem[]): Promise<PdfExportResult | null> {
  const hasCopyable = pages.some((page) => Boolean(pdfPageSource(page.imageUrl)))
  if (!hasCopyable) return null
  try {
    const out = await PDFDocument.create()
    const loaded = new Map<PdfSource, PDFDocument | null>()
    const imageCache = new Map<string, PDFImage>()
    for (const page of pages) {
      const src = pdfPageSource(page.imageUrl)
      if (src) {
        let srcDoc = loaded.get(src.source)
        if (srcDoc === undefined) {
          try {
            const doc = await PDFDocument.load(src.source.data, { ignoreEncryption: true })
            srcDoc = doc.isEncrypted ? null : doc
          } catch {
            srcDoc = null
          }
          loaded.set(src.source, srcDoc)
        }
        if (srcDoc && src.pageNumber >= 1 && src.pageNumber <= srcDoc.getPageCount()) {
          const [copied] = await out.copyPages(srcDoc, [src.pageNumber - 1])
          const currentRot = copied.getRotation().angle
          const nextRot = currentRot + (src.rotation || 0)
          if (page.overlays.length === 0) {
            if (src.rotation) copied.setRotation(degrees(((nextRot % 360) + 360) % 360))
            out.addPage(copied)
            continue
          }
          const totalRot = normalizeQuarterTurn(nextRot)
          if (totalRot !== null) {
            try {
              if (src.rotation) copied.setRotation(degrees(totalRot))
              const drew = await drawOverlaysOnPdfPage(out, copied, page, totalRot, imageCache)
              if (drew) {
                out.addPage(copied)
                continue
              }
            } catch {
              /* fall through to rasterizing this page */
            }
          }
        }
      }
      const canvas = await renderPageCanvas(page, EDGE_STEPS[0])
      const blob = await canvasToBlob(canvas, 'image/jpeg', QUALITY_HIGH)
      canvas.width = 0
      canvas.height = 0
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const image = await out.embedJpg(bytes)
      const width = Math.max(1, page.width * POINTS_PER_PAGE_UNIT)
      const height = Math.max(1, page.height * POINTS_PER_PAGE_UNIT)
      const pdfPage = out.addPage([width, height])
      pdfPage.drawImage(image, { x: 0, y: 0, width, height })
    }
    const saved = await out.save()
    return asResult(copyPdfBytes(saved))
  } catch {
    return null
  }
}

export async function pagesToPdf(
  pages: PageItem[],
  onProgress?: (message: string) => void
): Promise<PdfExportResult> {
  let smallest: PdfExportResult | null = null

  onProgress?.('PDF를 만드는 중')
  const hybrid = await tryHybridPdf(pages)
  if (hybrid) {
    smallest = smallerResult(smallest, hybrid)
    if (hybrid.withinLimit) return hybrid
  }

  for (const [edgeIndex, maxEdge] of EDGE_STEPS.entries()) {
    onProgress?.(edgeIndex === 0 ? 'PDF를 만드는 중' : '용량을 20MB 이하로 맞추는 중')

    const high = asResult(await pdfFromPages(pages, maxEdge, QUALITY_HIGH))
    smallest = smallerResult(smallest, high)
    if (high.withinLimit) return high

    // Lower resolution with clean JPEG reads better than full resolution with heavy JPEG artifacts.
    const floor = edgeIndex === EDGE_STEPS.length - 1 ? QUALITY_MIN : QUALITY_FLOOR
    const low = asResult(await pdfFromPages(pages, maxEdge, floor))
    smallest = smallerResult(smallest, low)
    if (!low.withinLimit) continue

    let lo = floor
    let hi = QUALITY_HIGH
    let bestFit = low
    for (let i = 0; i < 6; i++) {
      const mid = Math.round(((lo + hi) / 2) * 100) / 100
      if (mid <= lo + 0.01 || mid >= hi - 0.01) break
      onProgress?.('용량을 20MB 이하로 맞추는 중')
      const trial = asResult(await pdfFromPages(pages, maxEdge, mid))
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

const PRINT_MAX_EDGE = 3600
const PRINT_JPEG_QUALITY = 0.94

export type PrintOrientation = 'auto' | 'portrait' | 'landscape'

export async function renderPrintPreviewUrl(page: PageItem, maxEdge = 1100): Promise<string> {
  const canvas = await renderPageCanvas(page, maxEdge)
  try {
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.88)
    return URL.createObjectURL(blob)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

export async function pagesToPrintPages(
  pages: PageItem[],
  onProgress?: (message: string) => void,
  orientation: PrintOrientation = 'auto'
): Promise<{ data: ArrayBuffer; landscape: boolean }[]> {
  const out: { data: ArrayBuffer; landscape: boolean }[] = []
  for (const [index, page] of pages.entries()) {
    onProgress?.(pages.length > 1 ? `인쇄 준비 중 (${index + 1}/${pages.length})` : '인쇄 준비 중')
    const landscape =
      orientation === 'landscape' ? true : orientation === 'portrait' ? false : page.width > page.height
    if (page.overlays.length === 0) {
      try {
        const blob = await (await fetch(page.imageUrl)).blob()
        if (blob.type === 'image/jpeg') {
          const data = await blob.arrayBuffer()
          out.push({ data, landscape })
          continue
        }
      } catch {
        /* fall back to canvas flatten */
      }
    }
    const blob = await flattenPage(page, PRINT_JPEG_QUALITY, PRINT_MAX_EDGE, 'jpeg')
    const data = await blob.arrayBuffer()
    out.push({ data, landscape })
  }
  return out
}
