import { getDocument, GlobalWorkerOptions, PasswordResponses, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  type PDFObject
} from 'pdf-lib'
import type { OcrWord, PdfOutlineItem } from '../types'
import { canvasToJpegUrl, canvasToPngUrl } from './images'
import { joinWords, sameLine, sortReadingOrder } from './ocrSelect'
import { askPdfPassword, clearPasswordPrompt } from './passwordPrompt'
import { pdfDocumentOptions, registerPdfPage, type PdfSource } from './pdfSource'
import { spaceBetween } from './placeNames'
import { rememberThumbnail, shrinkForThumbnail } from './thumbs'

/** Page coordinates (overlays, OCR boxes, font sizes) are PDF points times this. */
const PDF_LOGICAL_SCALE = 2
/** The page raster is drawn at scan resolution, independent of the window. */
const RASTER_DPI = 300
const MAX_RASTER_EDGE = 4400
const MAX_RASTER_PIXELS = 16 * 1024 * 1024
const SCAN_JPEG_QUALITY = 0.95

/** Pixels per PDF point for the raster: 300 DPI, or the page's scan resolution when higher, within the caps. */
function rasterScale(pointsW: number, pointsH: number, scanDpi: number): number {
  let scale = Math.max(RASTER_DPI, scanDpi) / 72
  const edge = Math.max(pointsW, pointsH) * scale
  if (edge > MAX_RASTER_EDGE) scale *= MAX_RASTER_EDGE / edge
  const pixels = pointsW * pointsH * scale * scale
  if (pixels > MAX_RASTER_PIXELS) scale *= Math.sqrt(MAX_RASTER_PIXELS / pixels)
  return scale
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

GlobalWorkerOptions.workerSrc = assetUrl('pdf.worker.min.mjs')

export interface PdfPageImage {
  url: string
  /** Page coordinate size; the raster at `url` is larger. */
  width: number
  height: number
  /** Directly extracted PDF text layer when available, skipping image OCR. */
  ocrWords?: OcrWord[]
  ocrText?: string
  ocrSource?: 'pdf'
  /** Non-empty when the user unlocked this PDF with a password. */
  sourcePassword?: string
}

function canvasFits(width: number, height: number): boolean {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.width === width && canvas.height === height && width > 0 && height > 0
}

type RenderablePage = {
  getViewport: (params: { scale: number }) => { width: number; height: number; transform: number[] }
  getTextContent: () => Promise<{ items: Array<{ str?: string; transform?: number[]; width?: number; height?: number }> }>
  render: (params: {
    canvas: HTMLCanvasElement
    viewport: { width: number; height: number }
    intent: string
  }) => { promise: Promise<void>; cancel?: () => void }
}

async function renderPageToCanvas(page: RenderablePage, scale: number): Promise<HTMLCanvasElement> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const viewport = page.getViewport({ scale })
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

function charWeight(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  if (ch === ' ') return 0.45
  if ((code >= 0xac00 && code <= 0xd7a3) || (code >= 0x3000 && code <= 0x9fff) || (code >= 0xff00 && code <= 0xffef)) {
    return 1.0
  }
  return 0.56
}

/**
 * Extracts selectable words directly from a vector PDF page's text layer (10-30ms, exact text).
 * Returns undefined for scanned pages or broken-CMap fonts so Windows OCR reads them instead.
 */
async function extractPdfWords(page: RenderablePage): Promise<{ words: OcrWord[]; text: string } | undefined> {
  try {
    const tc = await page.getTextContent()
    if (!tc?.items?.length) return undefined
    const viewport = page.getViewport({ scale: PDF_LOGICAL_SCALE })
    const pieces: OcrWord[] = []
    let totalChars = 0
    let badChars = 0
    let readableChars = 0

    for (const raw of tc.items) {
      if (typeof raw.str !== 'string' || !raw.transform || raw.transform.length < 6) continue
      const str = raw.str
      if (!str.trim()) continue
      for (const ch of str) {
        if (/\s/.test(ch)) continue
        totalChars += 1
        const code = ch.codePointAt(0) ?? 0
        if (ch === '\uFFFD' || (code >= 0xe000 && code <= 0xf8ff) || code < 0x20) badChars += 1
        else if (/[가-힣A-Za-z0-9]/.test(ch)) readableChars += 1
      }

      const tx = Util.transform(viewport.transform, raw.transform)
      // Skip vertical/rotated decorative text; horizontal text has |tx[0]| >= |tx[1]|.
      if (Math.abs(tx[0]) < Math.abs(tx[1]) * 0.5 && Math.hypot(tx[0], tx[1]) > 0.1) continue
      const height = Math.max(6, Math.hypot(tx[2], tx[3]) || Math.abs(raw.height ?? 0) * PDF_LOGICAL_SCALE)
      const totalWidth = Math.max(2, Math.abs(raw.width ?? 0) * PDF_LOGICAL_SCALE)
      const baseX = tx[4]
      const topY = Math.max(0, tx[5] - height * 0.85)
      if (!Number.isFinite(baseX) || !Number.isFinite(topY) || baseX > viewport.width + 20 || topY > viewport.height + 20) {
        continue
      }

      const chars = Array.from(str)
      const weights = chars.map(charWeight)
      const weightSum = weights.reduce((a, b) => a + b, 0) || 1
      let acc = 0
      let i = 0
      while (i < chars.length) {
        if (/\s/.test(chars[i])) {
          acc += weights[i]
          i += 1
          continue
        }
        const startAcc = acc
        let token = ''
        while (i < chars.length && !/\s/.test(chars[i])) {
          token += chars[i]
          acc += weights[i]
          i += 1
        }
        const x = Math.max(0, baseX + (startAcc / weightSum) * totalWidth)
        const width = Math.max(2, ((acc - startAcc) / weightSum) * totalWidth)
        pieces.push({ text: token, x, y: topY, width, height })
      }
    }

    if (totalChars < 4 || readableChars < 3 || badChars / totalChars >= 0.05) return undefined
    if (pieces.length === 0) return undefined

    const sorted = sortReadingOrder(pieces)
    // Merge character-by-character PDF runs (e.g. "신"+"청"+"인") when gap is intra-word kerning.
    const merged: OcrWord[] = []
    for (const piece of sorted) {
      const prev = merged[merged.length - 1]
      if (prev && sameLine(prev, piece)) {
        const gap = piece.x - (prev.x + prev.width)
        const em = Math.max(4, Math.min(prev.height, piece.height))
        if (gap >= -em * 0.35 && gap <= em * 0.16) {
          const right = Math.max(prev.x + prev.width, piece.x + piece.width)
          const top = Math.min(prev.y, piece.y)
          const bottom = Math.max(prev.y + prev.height, piece.y + piece.height)
          prev.text += piece.text
          prev.y = top
          prev.width = right - prev.x
          prev.height = bottom - top
          continue
        }
      }
      merged.push({ ...piece })
    }

    const withSpaces = merged.map((word, index) => {
      if (index === 0) return { ...word, space: false }
      const prev = merged[index - 1]
      if (!sameLine(prev, word)) return { ...word, space: true }
      return { ...word, space: spaceBetween(prev, word) }
    })

    return { words: withSpaces, text: joinWords(withSpaces) }
  } catch {
    return undefined
  }
}

function num(dict: PDFDict, key: string): number {
  const value = dict.lookup(PDFName.of(key))
  return value instanceof PDFNumber ? value.asNumber() : 0
}

function isPlainJpegFilter(dict: PDFDict): boolean {
  const filter = dict.lookup(PDFName.of('Filter'))
  if (filter === PDFName.of('DCTDecode')) return true
  if (filter instanceof PDFArray && filter.size() === 1) {
    return dict.context.lookup(filter.get(0)) === PDFName.of('DCTDecode')
  }
  return false
}

function isRgbOrGray(dict: PDFDict): boolean {
  const cs = dict.lookup(PDFName.of('ColorSpace'))
  return cs === PDFName.of('DeviceRGB') || cs === PDFName.of('DeviceGray')
}

function isSimpleFullPageImageContent(
  doc: PDFDocument,
  contents: PDFObject | undefined,
  pageW: number,
  pageH: number
): boolean {
  if (!contents) return false
  try {
    const list: PDFObject[] =
      contents instanceof PDFArray
        ? Array.from({ length: contents.size() }, (_, i) => doc.context.lookup(contents.get(i))!).filter(Boolean)
        : [contents instanceof PDFRef ? doc.context.lookup(contents)! : contents].filter(Boolean)
    if (list.length === 0) return false
    let script = ''
    for (const item of list) {
      if (!(item instanceof PDFRawStream)) return false
      const decoded = decodePDFRawStream(item).decode()
      if (decoded.length > 2048) return false
      script += String.fromCharCode(...decoded) + '\n'
    }
    // Reject any text drawing or vector path/shading drawing operators.
    if (/(?:^|\s)(Tj|TJ|'|\"|S|s|f|F|f\*|B|B\*|b|b\*|sh)(?:\s|$)/.test(script)) return false
    const doMatches = script.match(/(?:^|\s)\/\S+\s+Do(?:\s|$)/g)
    if (!doMatches || doMatches.length !== 1) return false
    const cmMatches = [...script.matchAll(/([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+cm(?:\s|$)/g)]
    if (cmMatches.length === 0 || cmMatches.length > 8) return false
    // Compose consecutive cm matrices in PDF order: CTM' = M * CTM.
    let m: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0]
    for (const match of cmMatches) {
      const [a, b, c, d, e, f] = match.slice(1, 7).map(Number)
      m = [
        a * m[0] + b * m[2],
        a * m[1] + b * m[3],
        c * m[0] + d * m[2],
        c * m[1] + d * m[3],
        e * m[0] + f * m[2] + m[4],
        e * m[1] + f * m[3] + m[5]
      ]
    }
    const [a, b, c, d, e, f] = m
    if (Math.abs(b) > 0.01 || Math.abs(c) > 0.01) return false
    if (a < pageW * 0.95 || a > pageW * 1.05 || d < pageH * 0.95 || d > pageH * 1.05) return false
    if (Math.abs(e) > pageW * 0.03 || Math.abs(f) > pageH * 0.03) return false
    return true
  } catch {
    return false
  }
}

interface PageInspection {
  pointsW: number
  pointsH: number
  scanDpi: number
  directJpeg?: Uint8Array
}

interface PdfInspection {
  encrypted: boolean
  hasOutlines: boolean
  pages: PageInspection[]
}

/**
 * Reads page dictionaries without decoding images. Detects full-page scan DPI and identifies pure single-JPEG
 * scan pages whose raw JPEG bytes can be displayed directly with zero rendering or re-encoding overhead.
 */
async function inspectPdfPages(data: Uint8Array): Promise<PdfInspection | null> {
  try {
    const doc = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false })
    const encrypted = doc.isEncrypted
    const hasOutlines = doc.catalog.has(PDFName.of('Outlines'))
    const pages = doc.getPages().map((page): PageInspection => {
      const box = page.getCropBox()
      const pageW = Math.abs(box.width)
      const pageH = Math.abs(box.height)
      if (pageW < 1 || pageH < 1) return { pointsW: 595, pointsH: 842, scanDpi: 0 }
      const pageAspect = pageW / pageH
      let best = 0
      let directCandidate: PDFRawStream | null = null
      let xobjCount = 0
      let hasForm = false
      const seen = new Set<PDFObject>()
      const visit = (resources: PDFDict | undefined, depth: number): void => {
        const xobjects = resources?.lookup(PDFName.of('XObject'))
        if (!(xobjects instanceof PDFDict)) return
        for (const [, ref] of xobjects.entries()) {
          if (seen.has(ref)) continue
          seen.add(ref)
          if (depth === 0) xobjCount += 1
          const stream = ref instanceof PDFRef ? page.doc.context.lookup(ref) : ref
          if (!(stream instanceof PDFRawStream)) continue
          const subtype = stream.dict.lookup(PDFName.of('Subtype'))
          if (subtype === PDFName.of('Image')) {
            const w = num(stream.dict, 'Width')
            const h = num(stream.dict, 'Height')
            if (w < 64 || h < 64) continue
            const aspect = w / h
            const matches = Math.abs(aspect - pageAspect) / pageAspect < 0.04
            const turned = Math.abs(1 / aspect - pageAspect) / pageAspect < 0.04
            if (!matches && !turned) continue
            const dpi = matches ? (w / pageW) * 72 : (h / pageW) * 72
            best = Math.max(best, dpi)
            if (
              depth === 0 &&
              matches &&
              !encrypted &&
              w >= 600 &&
              h >= 600 &&
              Math.max(w, h) <= MAX_RASTER_EDGE &&
              w * h <= MAX_RASTER_PIXELS &&
              Math.abs(aspect - pageAspect) / pageAspect < 0.03 &&
              isPlainJpegFilter(stream.dict) &&
              isRgbOrGray(stream.dict) &&
              !stream.dict.has(PDFName.of('SMask')) &&
              !stream.dict.has(PDFName.of('Mask')) &&
              !stream.dict.has(PDFName.of('ImageMask')) &&
              !stream.dict.has(PDFName.of('Decode'))
            ) {
              directCandidate = stream
            }
          } else if (subtype === PDFName.of('Form') && depth < 2) {
            hasForm = true
            const inner = stream.dict.lookup(PDFName.of('Resources'))
            visit(inner instanceof PDFDict ? inner : undefined, depth + 1)
          }
        }
      }
      visit(page.node.Resources(), 0)

      let directJpeg: Uint8Array | undefined
      if (
        directCandidate &&
        xobjCount === 1 &&
        !hasForm &&
        page.getRotation().angle === 0 &&
        (page.node.Annots()?.size() ?? 0) === 0 &&
        isSimpleFullPageImageContent(doc, page.node.Contents(), pageW, pageH)
      ) {
        const raw = (directCandidate as PDFRawStream).contents
        if (raw.byteLength >= 4 && raw[0] === 0xff && raw[1] === 0xd8) {
          directJpeg = raw
        }
      }

      return { pointsW: pageW, pointsH: pageH, scanDpi: best, directJpeg }
    })
    return { encrypted, hasOutlines, pages }
  } catch {
    return null
  }
}

interface RawOutlineNode {
  title?: string
  dest?: string | unknown[] | null
  items?: RawOutlineNode[]
}

type OutlineReadablePdf = {
  numPages: number
  getOutline: () => Promise<RawOutlineNode[] | null>
  getDestination: (id: string) => Promise<unknown[] | null>
  getPageIndex: (ref: unknown) => Promise<number>
}

async function resolveOutlinePageNumber(
  pdf: OutlineReadablePdf,
  dest: string | unknown[] | null | undefined
): Promise<number | null> {
  if (!dest) return null
  try {
    const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : Array.isArray(dest) ? dest : null
    if (!Array.isArray(resolved) || resolved.length === 0) return null
    const ref = resolved[0]
    let pageIndex = -1
    if (typeof ref === 'number') {
      pageIndex = ref
    } else if (ref && typeof ref === 'object') {
      pageIndex = await pdf.getPageIndex(ref)
    }
    const pageNumber = pageIndex + 1
    return Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= pdf.numPages ? pageNumber : null
  } catch {
    return null
  }
}

async function mapOutlineNodes(
  pdf: OutlineReadablePdf,
  nodes: RawOutlineNode[] | null | undefined,
  depth = 0
): Promise<PdfOutlineItem[]> {
  if (!nodes?.length || depth > 12) return []
  const out: PdfOutlineItem[] = []
  for (const node of nodes) {
    const children = node.items?.length ? await mapOutlineNodes(pdf, node.items, depth + 1) : []
    const resolvedPage = await resolveOutlinePageNumber(pdf, node.dest)
    const pageNumber = resolvedPage ?? (children.length > 0 ? children[0].pageNumber : null)
    if (pageNumber === null) continue
    const title = (node.title ?? '').replace(/\s+/g, ' ').trim() || `페이지 ${pageNumber}`
    out.push({
      title,
      pageNumber,
      ...(children.length > 0 ? { children } : {})
    })
  }
  return out
}

async function extractPdfOutline(pdf: OutlineReadablePdf): Promise<PdfOutlineItem[]> {
  try {
    const raw = await pdf.getOutline()
    return await mapOutlineNodes(pdf, raw)
  } catch {
    return []
  }
}

export async function pdfFileToPages(
  file: File,
  onPage?: (current: number, total: number) => void,
  onImage?: (image: PdfPageImage) => void,
  signal?: AbortSignal,
  onOutline?: (outline: PdfOutlineItem[]) => void
): Promise<PdfPageImage[]> {
  const data = new Uint8Array(await file.arrayBuffer())
  if (data.byteLength < 5) {
    throw new Error(`${file.name} PDF 파일이 비어 있습니다.`)
  }
  const header = String.fromCharCode(data[0], data[1], data[2], data[3], data[4])
  if (!header.startsWith('%PDF')) {
    throw new Error(`${file.name}은 PDF 형식이 아닙니다.`)
  }

  let opened = (): void => undefined
  const source: PdfSource = { data, ready: new Promise<void>((resolve) => (opened = resolve)) }
  const inspection = await inspectPdfPages(data)

  // Fast path: every page is a pure full-page JPEG scan (e.g. 정부24 등본 or office scanner PDF).
  // Extracting the raw JPEG bytes skips pdf.js decoding and canvas re-encoding (~10-20ms per page).
  if (
    inspection &&
    !inspection.encrypted &&
    !inspection.hasOutlines &&
    inspection.pages.length > 0 &&
    inspection.pages.every((p) => p.directJpeg)
  ) {
    try {
      onOutline?.([])
      const pages: PdfPageImage[] = []
      const total = inspection.pages.length
      for (let i = 0; i < total; i += 1) {
        if (signal?.aborted) break
        const info = inspection.pages[i]
        onPage?.(i + 1, total)
        const copy = new Uint8Array(info.directJpeg!.byteLength)
        copy.set(info.directJpeg!)
        const url = URL.createObjectURL(new Blob([copy], { type: 'image/jpeg' }))
        registerPdfPage(url, { source, pageNumber: i + 1, rotation: 0, scan: true })
        const image: PdfPageImage = {
          url,
          width: Math.max(1, Math.round(info.pointsW * PDF_LOGICAL_SCALE)),
          height: Math.max(1, Math.round(info.pointsH * PDF_LOGICAL_SCALE))
        }
        pages.push(image)
        onImage?.(image)
      }
      return pages
    } finally {
      opened()
    }
  }

  // Standard path via pdf.js (supports vector PDFs, mixed scan/vector pages, encrypted PDFs, annotations).
  // pdf.js takes ownership of the bytes it is given; `data` stays for zoomed redraws.
  const loadingTask = getDocument(pdfDocumentOptions(data.slice()))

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
      source.password = password
      updatePassword(password)
    })
  }

  let pdf: Awaited<typeof loadingTask.promise> | null = null
  try {
    pdf = await loadingTask.promise
    clearPasswordPrompt()
    if (signal?.aborted) {
      await pdf.destroy()
      return []
    }

    if (onOutline) {
      const outline = await extractPdfOutline(pdf as unknown as OutlineReadablePdf)
      if (signal?.aborted) {
        await pdf.destroy()
        return []
      }
      onOutline(outline)
    }

    const pages: PdfPageImage[] = []

    for (let i = 1; i <= pdf.numPages; i += 1) {
      if (signal?.aborted) break
      onPage?.(i, pdf.numPages)
      const info = inspection?.pages[i - 1]
      if (info?.directJpeg) {
        const copy = new Uint8Array(info.directJpeg.byteLength)
        copy.set(info.directJpeg)
        const url = URL.createObjectURL(new Blob([copy], { type: 'image/jpeg' }))
        registerPdfPage(url, { source, pageNumber: i, rotation: 0, scan: true })
        const image: PdfPageImage = {
          url,
          width: Math.max(1, Math.round(info.pointsW * PDF_LOGICAL_SCALE)),
          height: Math.max(1, Math.round(info.pointsH * PDF_LOGICAL_SCALE)),
          ...(source.password ? { sourcePassword: source.password } : {})
        }
        pages.push(image)
        onImage?.(image)
        continue
      }

      const page = await pdf.getPage(i)
      const renderable = page as unknown as RenderablePage
      const points = page.getViewport({ scale: 1 })
      const scanDpi = info?.scanDpi ?? 0
      const [extracted, canvas] = await Promise.all([
        scanDpi > 0 ? Promise.resolve(undefined) : extractPdfWords(renderable),
        renderPageToCanvas(renderable, rasterScale(points.width, points.height, scanDpi))
      ])
      page.cleanup()
      const thumb = shrinkForThumbnail(canvas)
      // Scan noise makes lossless PNG slow and huge; the scan is already JPEG, so 0.95 loses nothing visible.
      const url = scanDpi > 0 ? await canvasToJpegUrl(canvas, SCAN_JPEG_QUALITY) : await canvasToPngUrl(canvas)
      canvas.width = 0
      canvas.height = 0
      if (thumb) rememberThumbnail(url, thumb)
      registerPdfPage(url, { source, pageNumber: i, rotation: 0, scan: scanDpi > 0 })
      const image: PdfPageImage = {
        url,
        width: Math.max(1, Math.round(points.width * PDF_LOGICAL_SCALE)),
        height: Math.max(1, Math.round(points.height * PDF_LOGICAL_SCALE)),
        ...(extracted ? { ocrWords: extracted.words, ocrText: extracted.text, ocrSource: 'pdf' as const } : {}),
        ...(source.password ? { sourcePassword: source.password } : {})
      }
      pages.push(image)
      onImage?.(image)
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
  } finally {
    opened()
  }
}

export async function pdfFileToDocument(
  file: File,
  onPage?: (current: number, total: number) => void,
  onImage?: (image: PdfPageImage) => void,
  signal?: AbortSignal
): Promise<{ pages: PdfPageImage[]; outline: PdfOutlineItem[] }> {
  let outline: PdfOutlineItem[] = []
  const pages = await pdfFileToPages(file, onPage, onImage, signal, (items) => {
    outline = items
  })
  return { pages, outline }
}
