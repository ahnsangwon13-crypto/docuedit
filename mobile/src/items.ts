import { baselineOffset, DEFAULT_FONT, measureTextWidth, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from '../../src/renderer/src/lib/textMetrics'
import type { Overlay, PageItem, SignatureOverlay, TextOverlay } from '../../src/renderer/src/types'

/** What the user puts on a page and can move around: typed text and signatures. */
export type Item = TextOverlay | SignatureOverlay
export const isItem = (overlay: Overlay | undefined): overlay is Item => overlay?.type === 'text' || overlay?.type === 'signature'

type Sheet = Pick<PageItem, 'width' | 'height'>

/** Font sizes in page units, which are half points: 28 prints as 14pt. */
export const TEXT_SIZE = 28
const MIN_TEXT = 12
const MAX_TEXT = 160
const MIN_SIGNATURE = 40

export const TEXT_COLORS: [string, string][] = [
  ['검정', '#111827'],
  ['파랑', '#1d4ed8'],
  ['빨강', '#d92d3a']
]

/** Breaks text the way the PDF export does: at any character, once a line is wider than `room`. */
function wrap(text: string, fontSize: number, room: number): string[] {
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = []
    let line = ''
    for (const ch of paragraph) {
      if (line && measureTextWidth(line + ch, fontSize, DEFAULT_FONT, false) > room) {
        lines.push(line)
        line = ch
      } else line += ch
    }
    return [...lines, line]
  })
}

const roomOn = (sheet: Sheet): number => sheet.width * 0.94

export function textLines(overlay: TextOverlay, sheet: Sheet): { text: string; y: number }[] {
  const first = TEXT_PAD_Y + baselineOffset(overlay.fontSize, overlay.fontFamily, overlay.bold)
  return wrap(overlay.text, overlay.fontSize, roomOn(sheet)).map((text, i) => ({ text, y: first + i * overlay.fontSize * TEXT_LINE_HEIGHT }))
}

/** Gives an item its size for the page it is on and keeps all of it on the paper. */
export function fitItem<T extends Item>(item: T, sheet: Sheet): T {
  let { width, height } = item
  if (item.type === 'text') {
    const lines = wrap(item.text, item.fontSize, roomOn(sheet))
    width = Math.max(...lines.map((line) => measureTextWidth(line, item.fontSize, item.fontFamily, item.bold))) + TEXT_PAD_X * 2 + 2 + item.fontSize * 0.06
    height = lines.length * item.fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2
  } else {
    const shrink = Math.min(1, sheet.width / width, sheet.height / height)
    width *= shrink
    height *= shrink
  }
  return {
    ...item,
    width,
    height,
    x: Math.max(0, Math.min(sheet.width - width, item.x)),
    y: Math.max(0, Math.min(sheet.height - height, item.y))
  }
}

export function scaleItem<T extends Item>(item: T, factor: number, sheet: Sheet): T {
  if (item.type === 'text') {
    return fitItem({ ...item, fontSize: Math.round(Math.max(MIN_TEXT, Math.min(MAX_TEXT, item.fontSize * factor))) }, sheet)
  }
  const longest = Math.max(item.width, item.height)
  const by = Math.max(MIN_SIGNATURE / longest, Math.min(factor, sheet.width / item.width, sheet.height / item.height))
  return fitItem({ ...item, width: item.width * by, height: item.height * by }, sheet)
}

/**
 * Follows the page through a quarter turn to the right. The item keeps its place on the paper but stays
 * upright, so text added to a photo that was lying on its side is still readable after turning it.
 */
export function turnItem<T extends Item>(item: T, before: Sheet): T {
  const x = before.height - (item.y + item.height / 2)
  const y = item.x + item.width / 2
  const sheet = { width: before.height, height: before.width }
  const sized = fitItem(item, sheet)
  return fitItem({ ...sized, x: x - sized.width / 2, y: y - sized.height / 2 }, sheet)
}

/** The same page with line breaks written out, so the PDF cannot break a line differently from the screen. */
export function readyForPdf(page: PageItem): PageItem {
  return {
    ...page,
    overlays: page.overlays.map((overlay) =>
      overlay.type === 'text'
        ? { ...overlay, text: wrap(overlay.text, overlay.fontSize, roomOn(page)).join('\n'), width: overlay.width + overlay.fontSize }
        : overlay
    )
  }
}

export interface SavedSignature {
  dataUrl: string
  width: number
  height: number
}

/** Kept only in this phone's app storage, and only when the user asks for it. */
const SIGNATURE_KEY = 'docuedit.mobile.signature'

export function savedSignature(): SavedSignature | null {
  try {
    const kept = JSON.parse(localStorage.getItem(SIGNATURE_KEY) ?? 'null') as SavedSignature | null
    return kept?.dataUrl?.startsWith('data:image/png') && kept.width > 0 && kept.height > 0 ? kept : null
  } catch {
    return null
  }
}

/** Returns false when the phone would not store it. */
export function keepSignature(signature: SavedSignature | null): boolean {
  try {
    if (signature) localStorage.setItem(SIGNATURE_KEY, JSON.stringify(signature))
    else localStorage.removeItem(SIGNATURE_KEY)
    return true
  } catch {
    return false
  }
}

export type Pen = { points: [number, number][] }[]

export function drawPen(ctx: CanvasRenderingContext2D, pen: Pen, width: number, color: string): void {
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const { points } of pen) {
    const [first] = points
    ctx.beginPath()
    if (points.length < 3) {
      ctx.arc(first[0], first[1], width / 2, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
    }
    ctx.moveTo(first[0], first[1])
    // Curves through the midpoints hide the corners between touch samples.
    for (let i = 1; i < points.length - 1; i += 1) {
      const [x, y] = points[i]
      const [nx, ny] = points[i + 1]
      ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2)
    }
    const last = points[points.length - 1]
    ctx.lineTo(last[0], last[1])
    ctx.stroke()
  }
}

/** The drawing on its own, cropped, with a transparent background and sharp enough for print. */
export function penToSignature(pen: Pen, width: number, color: string): SavedSignature {
  const all = pen.flatMap((stroke) => stroke.points)
  const pad = width
  const left = Math.min(...all.map(([x]) => x)) - pad
  const top = Math.min(...all.map(([, y]) => y)) - pad
  const w = Math.max(...all.map(([x]) => x)) + pad - left
  const h = Math.max(...all.map(([, y]) => y)) + pad - top
  const scale = Math.min(4, 1400 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(h * scale)
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.translate(-left, -top)
  drawPen(ctx, pen, width, color)
  return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h }
}
