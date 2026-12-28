import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { RotateDirection } from './images'

/** The opened PDF, kept in memory only so the shown page can be drawn again sharper when zoomed in. */
export interface PdfSource {
  data: Uint8Array
  password?: string
  /** Settles when opening has finished; a second pdf.js document on the same file stalls the first. */
  ready: Promise<void>
}

export interface PdfPageSource {
  source: PdfSource
  pageNumber: number
  /** Clockwise turns applied in DocuEdit, in degrees, on top of the page's own /Rotate. */
  rotation: number
  /** The page is a full-page scan: drawing it again below the raster's resolution gains nothing. */
  scan: boolean
}

// Keyed by page.imageUrl: a rotation makes a new image URL, and undo brings the old URL back with it.
const byImageUrl = new Map<string, PdfPageSource>()

export function registerPdfPage(imageUrl: string, page: PdfPageSource): void {
  byImageUrl.set(imageUrl, page)
}

export function pdfPageSource(imageUrl: string): PdfPageSource | undefined {
  return byImageUrl.get(imageUrl)
}

export function registerRotatedPage(fromUrl: string, toUrl: string, direction: RotateDirection): void {
  const from = byImageUrl.get(fromUrl)
  if (!from) return
  const turn = direction === 'right' ? 90 : 270
  byImageUrl.set(toUrl, { ...from, rotation: (from.rotation + turn) % 360 })
}

export function forgetPdfPage(imageUrl: string): void {
  byImageUrl.delete(imageUrl)
  if (open && ![...byImageUrl.values()].some((page) => page.source === open?.source)) closeOpen()
}

export function pdfjsAsset(kind: 'cmaps' | 'standard_fonts' | 'wasm' | 'iccs'): string {
  // The mobile web app has no Electron protocol and serves these next to the page.
  return window.api ? `docuedit://pdfjs/${kind}/` : new URL(`${kind}/`, document.baseURI).toString()
}

export function pdfDocumentOptions(data: Uint8Array, password?: string) {
  return {
    data,
    password,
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
  }
}

type LoadedPdf = Awaited<ReturnType<typeof getDocument>['promise']>

let open: { source: PdfSource; doc: Promise<LoadedPdf> } | null = null
let idleTimer = 0
const IDLE_CLOSE_MS = 60_000

function closeOpen(): void {
  const current = open
  open = null
  window.clearTimeout(idleTimer)
  if (current) void current.doc.then((doc) => doc.destroy()).catch(() => undefined)
}

function docFor(source: PdfSource): Promise<LoadedPdf> {
  if (open?.source !== source) {
    closeOpen()
    // pdf.js takes ownership of the bytes it is given.
    const doc = source.ready.then(() => getDocument(pdfDocumentOptions(source.data.slice(), source.password)).promise)
    open = { source, doc }
    doc.catch(() => {
      if (open?.source === source) open = null
    })
  }
  window.clearTimeout(idleTimer)
  idleTimer = window.setTimeout(closeOpen, IDLE_CLOSE_MS)
  return open.doc
}

export const MAX_ZOOM_EDGE = 8192
export const MAX_ZOOM_PIXELS = 32 * 1024 * 1024

/**
 * Draws the page at `targetWidth` device pixels wide (capped), for display only.
 * Resolves null when cancelled or when the page cannot be drawn.
 */
export async function renderPdfPageAt(
  page: PdfPageSource,
  targetWidth: number,
  signal: AbortSignal
): Promise<HTMLCanvasElement | null> {
  try {
    const doc = await docFor(page.source)
    if (signal.aborted) return null
    const pdfPage = await doc.getPage(page.pageNumber)
    if (signal.aborted) return null
    const rotation = (pdfPage.rotate + page.rotation) % 360
    const unit = pdfPage.getViewport({ scale: 1, rotation })
    let scale = targetWidth / Math.max(1, unit.width)
    const edge = Math.max(unit.width, unit.height) * scale
    if (edge > MAX_ZOOM_EDGE) scale *= MAX_ZOOM_EDGE / edge
    const pixels = unit.width * unit.height * scale * scale
    if (pixels > MAX_ZOOM_PIXELS) scale *= Math.sqrt(MAX_ZOOM_PIXELS / pixels)
    const viewport = pdfPage.getViewport({ scale, rotation })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    const task = pdfPage.render({ canvas, viewport, intent: 'display' })
    const cancel = (): void => task.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await task.promise
    } finally {
      signal.removeEventListener('abort', cancel)
    }
    return signal.aborted ? null : canvas
  } catch {
    return null
  }
}
