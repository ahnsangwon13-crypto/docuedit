import {
  degrees,
  LineCapStyle,
  PDFDocument,
  rgb,
  type PDFImage,
  type PDFPage,
  type RGB,
  type Rotation
} from 'pdf-lib'
import type {
  PageItem,
  PageNumberConfig,
  ShapeOverlay,
  SymbolOverlay,
  TextOverlay,
  WatermarkConfig
} from '../types'
import { loadImage } from './images'
import { isolatePages } from './pdfIsolate'
import { pdfPageSource, type PdfSource } from './pdfSource'
import { baselineOffset, fontStack, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from './textMetrics'

export const MAX_PDF_BYTES = 20 * 1024 * 1024

const IMAGE_QUALITY = 0.92
const IMAGE_MAX_EDGE = 4400
const QUALITY_HIGH = 0.92
const QUALITY_MIN = 0.2
const QUALITY_FLOOR = 0.7
/** First step keeps the page raster as it is (300 DPI A4 is 3508); later steps only to fit target bytes. */
const EDGE_STEPS = [4400, 3000, 2400, 2000, 1600, 1200, 900, 700, 600]

export type ImageSaveFormat = 'jpeg' | 'png'

export interface PdfExportResult {
  data: ArrayBuffer
  bytes: number
  withinLimit: boolean
}

export interface PdfExportOptions {
  maxBytes?: number
  password?: string
  pageNumbers?: PageNumberConfig
}

export interface PageRenderOptions {
  pageNumbers?: PageNumberConfig
  pageIndex?: number
  totalPages?: number
}

type ExtendedApi = Window['api'] & {
  encryptPdf?: (data: ArrayBuffer, userPassword: string) => Promise<ArrayBuffer>
}

export function formatPageNumberText(
  config: PageNumberConfig,
  index0: number,
  total: number
): string | null {
  if (config.skipFirst && index0 === 0) return null
  const num = config.start + index0
  const totalNum = config.start + Math.max(0, total - 1)
  switch (config.format) {
    case 'slash':
      return `${num} / ${totalNum}`
    case 'dash':
      return `- ${num} -`
    case 'plain':
      return `${num}`
    case 'pageOf':
      return `Page ${num} of ${totalNum}`
  }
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
  const texts = page.overlays.filter(
    (overlay): overlay is TextOverlay => overlay.type === 'text' && Boolean(overlay.text.trim())
  )
  await Promise.all(texts.map((overlay) => fonts.load(canvasFont(overlay, 1), overlay.text).catch(() => [])))
  await fonts.ready
}

function drawShapeOnCanvas(
  ctx: CanvasRenderingContext2D,
  overlay: ShapeOverlay,
  x: number,
  y: number,
  w: number,
  h: number,
  ox: number
): void {
  ctx.save()
  const color = overlay.color || '#facc15'
  const sw = Math.max(1, (overlay.strokeWidth || 3) * ox)

  if (overlay.kind === 'highlight') {
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = overlay.opacity ?? 0.35
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
    ctx.restore()
    return
  }

  ctx.globalAlpha = overlay.opacity ?? 1
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = sw
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (overlay.kind === 'rect') {
    const inset = sw / 2
    ctx.strokeRect(x + inset, y + inset, Math.max(1, w - sw), Math.max(1, h - sw))
  } else {
    const p1x = x + (overlay.x1 ?? 0) * w
    const p1y = y + (overlay.y1 ?? 0.5) * h
    const p2x = x + (overlay.x2 ?? 1) * w
    const p2y = y + (overlay.y2 ?? 0.5) * h
    ctx.beginPath()
    ctx.moveTo(p1x, p1y)
    ctx.lineTo(p2x, p2y)
    ctx.stroke()

    if (overlay.kind === 'arrow') {
      const angle = Math.atan2(p2y - p1y, p2x - p1x)
      const headLen = Math.max(sw * 3.4, Math.min(28 * ox, Math.hypot(p2x - p1x, p2y - p1y) * 0.35))
      const spread = Math.PI / 6
      ctx.beginPath()
      ctx.moveTo(p2x - headLen * Math.cos(angle - spread), p2y - headLen * Math.sin(angle - spread))
      ctx.lineTo(p2x, p2y)
      ctx.lineTo(p2x - headLen * Math.cos(angle + spread), p2y - headLen * Math.sin(angle + spread))
      ctx.stroke()
    }
  }

  ctx.restore()
}

function drawSymbolOnCanvas(
  ctx: CanvasRenderingContext2D,
  overlay: SymbolOverlay,
  x: number,
  y: number,
  w: number,
  h: number,
  ox: number
): void {
  ctx.save()
  const sw = Math.max(1.5, (overlay.strokeWidth ?? Math.max(2, Math.min(overlay.width, overlay.height) * 0.11)) * ox)
  ctx.strokeStyle = overlay.color || '#111827'
  ctx.lineWidth = sw
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (overlay.symbol === 'check') {
    ctx.beginPath()
    ctx.moveTo(x + w * 0.16, y + h * 0.54)
    ctx.lineTo(x + w * 0.42, y + h * 0.8)
    ctx.lineTo(x + w * 0.84, y + h * 0.22)
    ctx.stroke()
  } else if (overlay.symbol === 'circle') {
    ctx.beginPath()
    ctx.ellipse(
      x + w / 2,
      y + h / 2,
      Math.max(1, (w - sw * 1.4) / 2),
      Math.max(1, (h - sw * 1.4) / 2),
      0,
      0,
      Math.PI * 2
    )
    ctx.stroke()
  } else {
    ctx.beginPath()
    ctx.moveTo(x + w * 0.2, y + h * 0.2)
    ctx.lineTo(x + w * 0.8, y + h * 0.8)
    ctx.moveTo(x + w * 0.8, y + h * 0.2)
    ctx.lineTo(x + w * 0.2, y + h * 0.8)
    ctx.stroke()
  }

  ctx.restore()
}

function watermarkFontSize(wm: WatermarkConfig, minEdge: number): number {
  const factor = wm.size === 'small' ? 0.055 : wm.size === 'large' ? 0.135 : 0.09
  return Math.max(12, Math.round(minEdge * factor))
}

function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  wm: WatermarkConfig,
  width: number,
  height: number
): void {
  const text = wm.text.trim()
  if (!text) return

  ctx.save()
  const fontSize = watermarkFontSize(wm, Math.min(width, height))
  ctx.font = `700 ${fontSize}px ${fontStack('Malgun Gothic')}`
  ctx.fillStyle = wm.color || '#64748b'
  ctx.globalAlpha = Math.max(0.05, Math.min(0.95, wm.opacity))
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const rad = (wm.angle * Math.PI) / 180
  ctx.translate(width / 2, height / 2)
  ctx.rotate(rad)

  if (!wm.tiled) {
    ctx.fillText(text, 0, 0)
  } else {
    const diag = Math.hypot(width, height) * 0.75
    const textW = Math.max(fontSize * 2, ctx.measureText(text).width)
    const stepX = textW + fontSize * 2.1
    const stepY = fontSize * 3.1
    let row = 0
    for (let y = -diag; y <= diag; y += stepY) {
      const xOffset = row % 2 === 1 ? stepX * 0.5 : 0
      for (let x = -diag - stepX; x <= diag + stepX; x += stepX) {
        ctx.fillText(text, x + xOffset, y)
      }
      row += 1
    }
  }

  ctx.restore()
}

const PAGE_NUM_MARGIN_X = 36
const PAGE_NUM_MARGIN_Y = 26

function drawPageNumberOnCanvas(
  ctx: CanvasRenderingContext2D,
  config: PageNumberConfig,
  text: string,
  width: number,
  height: number,
  ox: number,
  oy: number
): void {
  ctx.save()
  // Page coordinates are 2x PDF points, so multiply pt size by 2 * ox.
  const fontSize = Math.max(10, config.fontSize * 2 * ox)
  ctx.font = `500 ${fontSize}px ${fontStack('Malgun Gothic')}`
  ctx.fillStyle = config.color || '#334155'

  const mx = PAGE_NUM_MARGIN_X * ox
  const my = PAGE_NUM_MARGIN_Y * oy

  if (config.position === 'bottom-center') {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillText(text, width / 2, height - my)
  } else if (config.position === 'bottom-right') {
    ctx.textAlign = 'right'
    ctx.textBaseline = 'bottom'
    ctx.fillText(text, width - mx, height - my)
  } else if (config.position === 'bottom-left') {
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText(text, mx, height - my)
  } else {
    ctx.textAlign = 'right'
    ctx.textBaseline = 'top'
    ctx.fillText(text, width - mx, my)
  }

  ctx.restore()
}

export async function renderPageCanvas(
  page: PageItem,
  maxEdge: number,
  opts?: PageRenderOptions
): Promise<HTMLCanvasElement> {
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
      if (overlay.stroke) {
        ctx.save()
        ctx.strokeStyle = overlay.color
        ctx.lineWidth = overlay.stroke.size * ox
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        overlay.stroke.points.forEach(([u, v], i) => {
          if (i === 0) ctx.moveTo(x + u * w, y + v * h)
          else ctx.lineTo(x + u * w, y + v * h)
        })
        ctx.stroke()
        ctx.restore()
        continue
      }
      ctx.fillStyle = overlay.color || '#ffffff'
      const bleedX = overlay.mask ? 0 : 0.8 * ox
      const bleedY = overlay.mask ? 0 : 0.8 * oy
      ctx.fillRect(x - bleedX, y - bleedY, w + bleedX * 2, h + bleedY * 2)
      continue
    }

    if (overlay.type === 'shape') {
      drawShapeOnCanvas(ctx, overlay, x, y, w, h, ox)
      continue
    }

    if (overlay.type === 'symbol') {
      drawSymbolOnCanvas(ctx, overlay, x, y, w, h, ox)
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

  if (page.watermark?.text.trim()) {
    drawWatermarkOnCanvas(ctx, page.watermark, width, height)
  }

  if (opts?.pageNumbers && typeof opts.pageIndex === 'number' && typeof opts.totalPages === 'number') {
    const label = formatPageNumberText(opts.pageNumbers, opts.pageIndex, opts.totalPages)
    if (label) {
      drawPageNumberOnCanvas(ctx, opts.pageNumbers, label, width, height, ox, oy)
    }
  }

  return canvas
}

async function flattenPage(
  page: PageItem,
  quality: number,
  maxEdge: number,
  format: ImageSaveFormat = 'jpeg',
  renderOpts?: PageRenderOptions
): Promise<Blob> {
  const canvas = await renderPageCanvas(page, maxEdge, renderOpts)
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
async function pdfFromPages(
  pages: PageItem[],
  maxEdge: number,
  quality: number,
  pageNumbers?: PageNumberConfig
): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create()
  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]
    const canvas = await renderPageCanvas(
      page,
      maxEdge,
      pageNumbers ? { pageNumbers, pageIndex: index, totalPages: pages.length } : undefined
    )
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

function asResult(data: ArrayBuffer, limitBytes: number): PdfExportResult {
  const bytes = data.byteLength
  return { data, bytes, withinLimit: bytes <= limitBytes }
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

function mapVisualPointToPdf(
  px: number,
  py: number,
  pageWidth: number,
  pageHeight: number,
  box: PdfBox,
  totalRot: QuarterTurn
): { x: number; y: number } {
  const viewW = totalRot === 90 || totalRot === 270 ? box.height : box.width
  const viewH = totalRot === 90 || totalRot === 270 ? box.width : box.height
  const u = (px / Math.max(1, pageWidth)) * viewW
  const v = (py / Math.max(1, pageHeight)) * viewH

  if (totalRot === 90) {
    return { x: box.x + v, y: box.y + u }
  }
  if (totalRot === 180) {
    return { x: box.x + box.width - u, y: box.y + v }
  }
  if (totalRot === 270) {
    return { x: box.x + box.width - v, y: box.y + box.height - u }
  }
  return { x: box.x + u, y: box.y + box.height - v }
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

async function renderWatermarkPng(
  wm: WatermarkConfig,
  pageW: number,
  pageH: number
): Promise<Uint8Array | null> {
  if (!wm.text.trim()) return null
  const scale = Math.min(1, 1600 / Math.max(1, pageW, pageH))
  const width = Math.max(1, Math.round(pageW * scale))
  const height = Math.max(1, Math.round(pageH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  drawWatermarkOnCanvas(ctx, wm, width, height)
  const blob = await canvasToBlob(canvas, 'image/png')
  canvas.width = 0
  canvas.height = 0
  return new Uint8Array(await blob.arrayBuffer())
}

async function renderPageNumberBadgePng(
  config: PageNumberConfig,
  text: string
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const fontSizePageUnits = Math.max(10, config.fontSize * 2)
  const scale = 3
  const probe = document.createElement('canvas')
  const pCtx = probe.getContext('2d')
  if (!pCtx) throw new Error('캔버스를 사용할 수 없습니다.')
  pCtx.font = `500 ${fontSizePageUnits * scale}px ${fontStack('Malgun Gothic')}`
  const measuredW = pCtx.measureText(text).width / scale
  const padX = 6
  const padY = 4
  const boxW = Math.max(16, Math.ceil(measuredW + padX * 2))
  const boxH = Math.max(14, Math.ceil(fontSizePageUnits * 1.35 + padY * 2))

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(boxW * scale))
  canvas.height = Math.max(1, Math.round(boxH * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.font = `500 ${fontSizePageUnits * scale}px ${fontStack('Malgun Gothic')}`
  ctx.fillStyle = config.color || '#334155'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2)

  const blob = await canvasToBlob(canvas, 'image/png')
  canvas.width = 0
  canvas.height = 0
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: boxW, height: boxH }
}

function drawShapeOnPdfPage(
  pdfPage: PDFPage,
  overlay: ShapeOverlay,
  page: PageItem,
  box: PdfBox,
  totalRot: QuarterTurn
): void {
  const viewW = totalRot === 90 || totalRot === 270 ? box.height : box.width
  const ptScale = viewW / Math.max(1, page.width)
  const color = parseCssColor(overlay.color || '#facc15')
  const thickness = Math.max(0.75, (overlay.strokeWidth || 3) * ptScale)

  if (overlay.kind === 'highlight') {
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
    pdfPage.drawRectangle({
      ...rect,
      color,
      opacity: overlay.opacity ?? 0.35
    })
    return
  }

  if (overlay.kind === 'rect') {
    const inset = (overlay.strokeWidth || 3) / 2
    const rect = mapVisualRectToPdf(
      overlay.x + inset,
      overlay.y + inset,
      Math.max(1, overlay.width - inset * 2),
      Math.max(1, overlay.height - inset * 2),
      page.width,
      page.height,
      box,
      totalRot
    )
    pdfPage.drawRectangle({
      ...rect,
      borderColor: color,
      borderWidth: thickness,
      borderOpacity: overlay.opacity ?? 1
    })
    return
  }

  const vx1 = overlay.x + (overlay.x1 ?? 0) * overlay.width
  const vy1 = overlay.y + (overlay.y1 ?? 0.5) * overlay.height
  const vx2 = overlay.x + (overlay.x2 ?? 1) * overlay.width
  const vy2 = overlay.y + (overlay.y2 ?? 0.5) * overlay.height
  const start = mapVisualPointToPdf(vx1, vy1, page.width, page.height, box, totalRot)
  const end = mapVisualPointToPdf(vx2, vy2, page.width, page.height, box, totalRot)
  const opacity = overlay.opacity ?? 1

  pdfPage.drawLine({
    start,
    end,
    thickness,
    color,
    opacity,
    lineCap: LineCapStyle.Round
  })

  if (overlay.kind === 'arrow') {
    const angle = Math.atan2(vy2 - vy1, vx2 - vx1)
    const headLen = Math.max(
      (overlay.strokeWidth || 3) * 3.4,
      Math.min(28, Math.hypot(vx2 - vx1, vy2 - vy1) * 0.35)
    )
    const spread = Math.PI / 6
    const h1 = mapVisualPointToPdf(
      vx2 - headLen * Math.cos(angle - spread),
      vy2 - headLen * Math.sin(angle - spread),
      page.width,
      page.height,
      box,
      totalRot
    )
    const h2 = mapVisualPointToPdf(
      vx2 - headLen * Math.cos(angle + spread),
      vy2 - headLen * Math.sin(angle + spread),
      page.width,
      page.height,
      box,
      totalRot
    )
    pdfPage.drawLine({ start: h1, end, thickness, color, opacity, lineCap: LineCapStyle.Round })
    pdfPage.drawLine({ start: h2, end, thickness, color, opacity, lineCap: LineCapStyle.Round })
  }
}

function drawSymbolOnPdfPage(
  pdfPage: PDFPage,
  overlay: SymbolOverlay,
  page: PageItem,
  box: PdfBox,
  totalRot: QuarterTurn
): void {
  const viewW = totalRot === 90 || totalRot === 270 ? box.height : box.width
  const viewH = totalRot === 90 || totalRot === 270 ? box.width : box.height
  const sx = viewW / Math.max(1, page.width)
  const sy = viewH / Math.max(1, page.height)
  const swPage = overlay.strokeWidth ?? Math.max(2, Math.min(overlay.width, overlay.height) * 0.11)
  const thickness = Math.max(0.9, swPage * sx)
  const color = parseCssColor(overlay.color || '#111827')

  const pt = (fx: number, fy: number) =>
    mapVisualPointToPdf(
      overlay.x + overlay.width * fx,
      overlay.y + overlay.height * fy,
      page.width,
      page.height,
      box,
      totalRot
    )

  if (overlay.symbol === 'check') {
    const p1 = pt(0.16, 0.54)
    const p2 = pt(0.42, 0.8)
    const p3 = pt(0.84, 0.22)
    pdfPage.drawLine({ start: p1, end: p2, thickness, color, lineCap: LineCapStyle.Round })
    pdfPage.drawLine({ start: p2, end: p3, thickness, color, lineCap: LineCapStyle.Round })
  } else if (overlay.symbol === 'circle') {
    const center = pt(0.5, 0.5)
    const rx = Math.max(1, ((overlay.width - swPage * 1.4) / 2) * sx)
    const ry = Math.max(1, ((overlay.height - swPage * 1.4) / 2) * sy)
    const xScale = totalRot === 90 || totalRot === 270 ? ry : rx
    const yScale = totalRot === 90 || totalRot === 270 ? rx : ry
    pdfPage.drawEllipse({
      x: center.x,
      y: center.y,
      xScale,
      yScale,
      borderColor: color,
      borderWidth: thickness
    })
  } else {
    pdfPage.drawLine({ start: pt(0.2, 0.2), end: pt(0.8, 0.8), thickness, color, lineCap: LineCapStyle.Round })
    pdfPage.drawLine({ start: pt(0.8, 0.2), end: pt(0.2, 0.8), thickness, color, lineCap: LineCapStyle.Round })
  }
}

async function drawOverlaysOnPdfPage(
  out: PDFDocument,
  pdfPage: PDFPage,
  page: PageItem,
  totalRot: QuarterTurn,
  imageCache: Map<string, PDFImage>,
  pageNumberConfig?: PageNumberConfig,
  pageNumberText?: string | null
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

    if (overlay.type === 'shape') {
      drawShapeOnPdfPage(pdfPage, overlay, page, box, totalRot)
      continue
    }

    if (overlay.type === 'symbol') {
      drawSymbolOnPdfPage(pdfPage, overlay, page, box, totalRot)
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

  if (page.watermark?.text.trim()) {
    const wmBytes = await renderWatermarkPng(page.watermark, page.width, page.height)
    if (wmBytes) {
      const embedded = await out.embedPng(wmBytes)
      const rect = mapVisualRectToPdf(0, 0, page.width, page.height, page.width, page.height, box, totalRot)
      pdfPage.drawImage(embedded, rect)
    }
  }

  if (pageNumberConfig && pageNumberText) {
    const badge = await renderPageNumberBadgePng(pageNumberConfig, pageNumberText)
    const embedded = await out.embedPng(badge.bytes)
    let rx = (page.width - badge.width) / 2
    let ry = page.height - PAGE_NUM_MARGIN_Y - badge.height
    if (pageNumberConfig.position === 'bottom-right') {
      rx = page.width - PAGE_NUM_MARGIN_X - badge.width
    } else if (pageNumberConfig.position === 'bottom-left') {
      rx = PAGE_NUM_MARGIN_X
    } else if (pageNumberConfig.position === 'top-right') {
      rx = page.width - PAGE_NUM_MARGIN_X - badge.width
      ry = PAGE_NUM_MARGIN_Y
    }
    const rect = mapVisualRectToPdf(rx, ry, badge.width, badge.height, page.width, page.height, box, totalRot)
    pdfPage.drawImage(embedded, rect)
  }

  return true
}

/**
 * Preserves original PDF vector pages (keeping vectors, fonts, searchable text and tiny file sizes)
 * for both untouched and edited PDF-origin pages by drawing overlays directly onto copied PDF pages.
 * Falls back cleanly to full-page rasterization for image-origin pages, encrypted/unusual source PDFs,
 * or when the combined result exceeds the requested byte limit.
 *
 * Pages with a mask or erased text are always rasterized: a rectangle drawn over the original page
 * leaves the covered text inside the file. scripts/redaction-test checks this.
 */
async function tryHybridPdf(
  pages: PageItem[],
  limitBytes: number,
  pageNumbers?: PageNumberConfig
): Promise<PdfExportResult | null> {
  const hasCopyable = pages.some((page) => Boolean(pdfPageSource(page.imageUrl)))
  if (!hasCopyable) return null
  try {
    const out = await PDFDocument.create()
    const loaded = new Map<PdfSource, { doc: PDFDocument; uncertain: Set<number> } | null>()
    const copyable = (page: PageItem): ReturnType<typeof pdfPageSource> =>
      page.overlays.some((overlay) => overlay.type === 'erase') ? undefined : pdfPageSource(page.imageUrl)
    const imageCache = new Map<string, PDFImage>()
    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index]
      const pageNumberText = pageNumbers ? formatPageNumberText(pageNumbers, index, pages.length) : null
      const hasEdits =
        page.overlays.length > 0 || Boolean(page.watermark?.text.trim()) || Boolean(pageNumberText)

      const src = copyable(page)
      if (src) {
        let entry = loaded.get(src.source)
        if (entry === undefined) {
          try {
            const doc = await PDFDocument.load(src.source.data, { ignoreEncryption: true })
            if (doc.isEncrypted) entry = null
            else {
              const kept = new Set<number>()
              for (const item of pages) {
                const other = copyable(item)
                if (other?.source === src.source) kept.add(other.pageNumber - 1)
              }
              entry = { doc, uncertain: isolatePages(doc, kept) }
            }
          } catch {
            entry = null
          }
          loaded.set(src.source, entry)
        }
        const srcDoc = entry?.doc
        if (
          srcDoc &&
          src.pageNumber >= 1 &&
          src.pageNumber <= srcDoc.getPageCount() &&
          !entry?.uncertain.has(src.pageNumber - 1)
        ) {
          const [copied] = await out.copyPages(srcDoc, [src.pageNumber - 1])
          const currentRot = copied.getRotation().angle
          const nextRot = currentRot + (src.rotation || 0)
          if (!hasEdits) {
            if (src.rotation) copied.setRotation(degrees(((nextRot % 360) + 360) % 360))
            out.addPage(copied)
            continue
          }
          const totalRot = normalizeQuarterTurn(nextRot)
          if (totalRot !== null) {
            try {
              if (src.rotation) copied.setRotation(degrees(totalRot))
              const drew = await drawOverlaysOnPdfPage(
                out,
                copied,
                page,
                totalRot,
                imageCache,
                pageNumbers,
                pageNumberText
              )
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
      const canvas = await renderPageCanvas(
        page,
        EDGE_STEPS[0],
        pageNumbers ? { pageNumbers, pageIndex: index, totalPages: pages.length } : undefined
      )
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
    return asResult(copyPdfBytes(saved), limitBytes)
  } catch {
    return null
  }
}

async function maybeEncryptResult(
  result: PdfExportResult,
  password: string | undefined,
  limitBytes: number,
  onProgress?: (message: string) => void
): Promise<PdfExportResult> {
  const trimmed = password?.trim()
  if (!trimmed) return result
  const api = window.api as ExtendedApi | undefined
  if (!api?.encryptPdf) {
    throw new Error('PDF 암호화 기능을 사용할 수 없습니다.')
  }
  onProgress?.('PDF에 비밀번호를 설정하는 중')
  const encrypted = await api.encryptPdf(result.data, trimmed)
  return asResult(encrypted, limitBytes + 32 * 1024)
}

export async function pagesToPdf(
  pages: PageItem[],
  onProgress?: (message: string) => void,
  opts?: PdfExportOptions
): Promise<PdfExportResult> {
  // Encrypting adds a few bytes to every object, so leave room for it under the limit.
  const limitBytes = (opts?.maxBytes ?? MAX_PDF_BYTES) - (opts?.password?.trim() ? 32 * 1024 : 0)
  const pageNumbers = opts?.pageNumbers
  const limitLabel = Number.isFinite(limitBytes) ? formatMb(limitBytes) : ''
  let smallest: PdfExportResult | null = null

  onProgress?.('PDF를 만드는 중')
  const hybrid = await tryHybridPdf(pages, limitBytes, pageNumbers)
  if (hybrid) {
    smallest = smallerResult(smallest, hybrid)
    if (hybrid.withinLimit) {
      return maybeEncryptResult(hybrid, opts?.password, limitBytes, onProgress)
    }
  }

  for (const [edgeIndex, maxEdge] of EDGE_STEPS.entries()) {
    onProgress?.(
      edgeIndex === 0 || !limitLabel ? 'PDF를 만드는 중' : `용량을 ${limitLabel} 이하로 맞추는 중`
    )

    const high = asResult(await pdfFromPages(pages, maxEdge, QUALITY_HIGH, pageNumbers), limitBytes)
    smallest = smallerResult(smallest, high)
    if (high.withinLimit) {
      return maybeEncryptResult(high, opts?.password, limitBytes, onProgress)
    }

    // Lower resolution with clean JPEG reads better than full resolution with heavy JPEG artifacts.
    const floor = edgeIndex === EDGE_STEPS.length - 1 ? QUALITY_MIN : QUALITY_FLOOR
    const low = asResult(await pdfFromPages(pages, maxEdge, floor, pageNumbers), limitBytes)
    smallest = smallerResult(smallest, low)
    if (!low.withinLimit) continue

    let lo = floor
    let hi = QUALITY_HIGH
    let bestFit = low
    for (let i = 0; i < 6; i++) {
      const mid = Math.round(((lo + hi) / 2) * 100) / 100
      if (mid <= lo + 0.01 || mid >= hi - 0.01) break
      onProgress?.(`용량을 ${limitLabel} 이하로 맞추는 중`)
      const trial = asResult(await pdfFromPages(pages, maxEdge, mid, pageNumbers), limitBytes)
      if (trial.withinLimit) {
        bestFit = trial
        lo = mid
      } else {
        smallest = smallerResult(smallest, trial)
        hi = mid
      }
    }
    return maybeEncryptResult(bestFit, opts?.password, limitBytes, onProgress)
  }

  const finalResult = smallest ?? { data: new ArrayBuffer(0), bytes: 0, withinLimit: true }
  return maybeEncryptResult(finalResult, opts?.password, limitBytes, onProgress)
}

function isContiguous(indices: number[]): boolean {
  for (let i = 1; i < indices.length; i += 1) {
    if (indices[i] !== indices[i - 1] + 1) return false
  }
  return true
}

export async function splitPagesToPdfs(
  pages: PageItem[],
  groups: number[][],
  baseName: string,
  onProgress?: (message: string) => void,
  pageNumbers?: PageNumberConfig
): Promise<{ name: string; data: ArrayBuffer }[]> {
  const stem = fileStem(baseName)
  const validGroups = groups
    .map((group) => group.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < pages.length))
    .filter((group) => group.length > 0)

  const pad = String(Math.max(1, pages.length)).length
  const usedNames = new Set<string>()
  const out: { name: string; data: ArrayBuffer }[] = []

  for (let i = 0; i < validGroups.length; i += 1) {
    const indices = validGroups[i]
    const groupPages = indices.map((idx) => pages[idx])
    onProgress?.(`PDF 분할 중 (${i + 1}/${validGroups.length})`)
    const result = await pagesToPdf(groupPages, undefined, {
      maxBytes: Infinity,
      pageNumbers
    })

    let candidate: string
    if (indices.length === 1) {
      candidate = `${stem}_${String(indices[0] + 1).padStart(pad, '0')}.pdf`
    } else if (isContiguous(indices)) {
      const a = String(indices[0] + 1).padStart(pad, '0')
      const b = String(indices[indices.length - 1] + 1).padStart(pad, '0')
      candidate = `${stem}_${a}-${b}.pdf`
    } else {
      candidate = `${stem}_part${String(i + 1).padStart(2, '0')}.pdf`
    }

    if (usedNames.has(candidate)) {
      let n = 2
      const base = candidate.replace(/\.pdf$/i, '')
      while (usedNames.has(`${base}_${n}.pdf`)) n += 1
      candidate = `${base}_${n}.pdf`
    }
    usedNames.add(candidate)
    out.push({ name: candidate, data: result.data })
  }

  return out
}

export async function pagesToImages(
  pages: PageItem[],
  format: ImageSaveFormat = 'jpeg',
  pageNumbers?: PageNumberConfig
): Promise<{ name: string; data: ArrayBuffer }[]> {
  const ext = format === 'png' ? '.png' : '.jpg'
  const files: { name: string; data: ArrayBuffer }[] = []
  const pad = String(pages.length).length

  for (const [index, page] of pages.entries()) {
    const blob = await flattenPage(
      page,
      IMAGE_QUALITY,
      IMAGE_MAX_EDGE,
      format,
      pageNumbers ? { pageNumbers, pageIndex: index, totalPages: pages.length } : undefined
    )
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

export async function renderPrintPreviewUrl(
  page: PageItem,
  maxEdge = 1100,
  renderOpts?: PageRenderOptions
): Promise<string> {
  const canvas = await renderPageCanvas(page, maxEdge, renderOpts)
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
  orientation: PrintOrientation = 'auto',
  pageNumbers?: PageNumberConfig
): Promise<{ data: ArrayBuffer; landscape: boolean }[]> {
  const out: { data: ArrayBuffer; landscape: boolean }[] = []
  for (const [index, page] of pages.entries()) {
    onProgress?.(pages.length > 1 ? `인쇄 준비 중 (${index + 1}/${pages.length})` : '인쇄 준비 중')
    const landscape =
      orientation === 'landscape' ? true : orientation === 'portrait' ? false : page.width > page.height
    const pageNumberText = pageNumbers ? formatPageNumberText(pageNumbers, index, pages.length) : null
    if (page.overlays.length === 0 && !page.watermark?.text.trim() && !pageNumberText) {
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
    const blob = await flattenPage(
      page,
      PRINT_JPEG_QUALITY,
      PRINT_MAX_EDGE,
      'jpeg',
      pageNumbers ? { pageNumbers, pageIndex: index, totalPages: pages.length } : undefined
    )
    const data = await blob.arrayBuffer()
    out.push({ data, landscape })
  }
  return out
}
