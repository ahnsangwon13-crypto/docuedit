import { canvasToJpegUrl, loadImage } from '../../src/renderer/src/lib/images'
import { pdfPageSource } from '../../src/renderer/src/lib/pdfSource'
import { DEFAULT_CORNERS, solveHomography, type Pt, type QuadCorners, type ScanFilter } from '../../src/renderer/src/lib/scanEnhance'
import type { Overlay, PageItem } from '../../src/renderer/src/types'
import { fitItem, isItem, scaleItem } from './items'
import { findSheet } from './sheetFinder'

/** A4 in page units (PDF points x 2). */
const A4_LONG = 1684
const A4_SHORT = 1191

export const LOOKS: [ScanFilter, string][] = [
  ['none', '원래 색'],
  ['document', '깨끗하게'],
  ['bw', '흑백']
]

export const wholePage = (): QuadCorners => DEFAULT_CORNERS.map((c) => ({ ...c })) as QuadCorners
export const isWhole = (corners: QuadCorners): boolean =>
  corners.every((c, i) => Math.abs(c.x - DEFAULT_CORNERS[i].x) < 0.001 && Math.abs(c.y - DEFAULT_CORNERS[i].y) < 0.001)

/** A PDF page made of real text, which correcting would turn into a picture. */
export function isTextPdf(page: PageItem): boolean {
  const source = pdfPageSource(page.imageUrl)
  return Boolean(source && !source.scan)
}

/** The sheet in a photo, or null when the whole picture should be used. */
export async function suggestCorners(page: PageItem): Promise<QuadCorners | null> {
  if (isTextPdf(page)) return null
  return findSheet(page.imageUrl).catch(() => null)
}

/** Page size after correcting, for a picture of w x h pixels. */
export function scannedSize(page: PageItem, corners: QuadCorners, w: number, h: number): { width: number; height: number } {
  if (isWhole(corners)) return { width: page.width, height: page.height }
  if (pdfPageSource(page.imageUrl)) {
    // A cut-out part of a PDF page keeps its printed size.
    const [tl, tr, , bl] = corners.map((c) => ({ x: c.x * page.width, y: c.y * page.height }))
    const br = { x: corners[2].x * page.width, y: corners[2].y * page.height }
    return {
      width: Math.round(Math.max(Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(br.x - bl.x, br.y - bl.y))),
      height: Math.round(Math.max(Math.hypot(bl.x - tl.x, bl.y - tl.y), Math.hypot(br.x - tr.x, br.y - tr.y)))
    }
  }
  const short = (Math.min(w, h) / Math.max(w, h)) * A4_LONG
  // Side lengths in a slanted photo are only nearly right, so what is nearly A4 becomes exactly A4.
  const fitted = Math.abs(short / A4_SHORT - 1) < 0.05 ? A4_SHORT : Math.max(1, Math.round(short))
  return w > h ? { width: A4_LONG, height: fitted } : { width: fitted, height: A4_LONG }
}

/** The part of a polygon inside a convex, clockwise one. */
function clip(polygon: Pt[], inside: Pt[]): Pt[] {
  let out = polygon
  for (let i = 0; i < inside.length && out.length; i += 1) {
    const a = inside[i]
    const b = inside[(i + 1) % inside.length]
    const depth = (p: Pt): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    const next: Pt[] = []
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length]
      const dp = depth(p)
      const dq = depth(q)
      if (dp >= 0) next.push(p)
      if (dp >= 0 !== dq >= 0) next.push({ x: p.x + ((q.x - p.x) * dp) / (dp - dq), y: p.y + ((q.y - p.y) * dp) / (dp - dq) })
    })
    out = next
  }
  return out
}

/**
 * Moves what lies on the page along with the correction. A mask becomes the upright box around its new
 * outline, so it covers at least everything it covered before; one wholly outside the kept part goes with
 * the part that is cut away. Text and signatures keep their spot and size on the paper and stay upright.
 */
export function carryOverlays(page: PageItem, corners: QuadCorners, size: { width: number; height: number }): Overlay[] {
  if (isWhole(corners)) return page.overlays
  const m = solveHomography(corners, wholePage())
  const map = (p: Pt): Pt => {
    const depth = m[6] * p.x + m[7] * p.y + m[8]
    return { x: ((m[0] * p.x + m[1] * p.y + m[2]) / depth) * size.width, y: ((m[3] * p.x + m[4] * p.y + m[5]) / depth) * size.height }
  }
  const area = Math.abs((corners[2].x - corners[0].x) * (corners[3].y - corners[1].y) - (corners[3].x - corners[1].x) * (corners[2].y - corners[0].y)) / 2
  const growth = Math.sqrt((size.width * size.height) / (area * page.width * page.height))
  return page.overlays.flatMap((overlay): Overlay[] => {
    const l = overlay.x / page.width
    const t = overlay.y / page.height
    const r = (overlay.x + overlay.width) / page.width
    const b = (overlay.y + overlay.height) / page.height
    if (isItem(overlay)) {
      const inside = clip([{ x: (l + r) / 2, y: (t + b) / 2 }], corners)
      const nearest = { x: Math.max(0, Math.min(1, (l + r) / 2)), y: Math.max(0, Math.min(1, (t + b) / 2)) }
      const centre = map(inside[0] ?? nearest)
      const sized = scaleItem(overlay, growth, size)
      const x = Number.isFinite(centre.x) ? centre.x : size.width / 2
      const y = Number.isFinite(centre.y) ? centre.y : size.height / 2
      return [fitItem({ ...sized, x: x - sized.width / 2, y: y - sized.height / 2 }, size)]
    }
    const kept = clip([{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }], corners).map(map)
    if (kept.length < 3) return []
    const margin = 2
    const x = Math.max(0, Math.min(...kept.map((p) => p.x)) - margin)
    const y = Math.max(0, Math.min(...kept.map((p) => p.y)) - margin)
    return [
      {
        ...overlay,
        x,
        y,
        width: Math.min(size.width, Math.max(...kept.map((p) => p.x)) + margin) - x,
        height: Math.min(size.height, Math.max(...kept.map((p) => p.y)) + margin) - y
      }
    ]
  })
}

/** The page picture with its masks painted in, so the correction screen and its magnifier never show what is hidden. */
export async function maskedPicture(page: PageItem, maxEdge = 1600): Promise<string> {
  const image = await loadImage(page.imageUrl)
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  const sx = canvas.width / page.width
  const sy = canvas.height / page.height
  for (const o of page.overlays) {
    if (o.type !== 'erase') continue
    ctx.fillStyle = o.color
    ctx.fillRect(Math.floor(o.x * sx) - 1, Math.floor(o.y * sy) - 1, Math.ceil(o.width * sx) + 2, Math.ceil(o.height * sy) + 2)
  }
  const url = await canvasToJpegUrl(canvas, 0.9)
  canvas.width = 0
  canvas.height = 0
  return url
}
