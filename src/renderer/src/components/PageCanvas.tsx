import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { clearSignatureClipboardMemory, clipboardHasImage, copyImageUrlToClipboard, copySignatureClip, imageFilesFromPaste, insertClipboardImage, insertPastedImages, pasteSignatureClip, setOcrPasteGuard } from '../lib/clipboardImage'
import { formatPageNumberText } from '../lib/export'
import { prepareRedact, redactPlan } from '../lib/redact'
import { loadImage } from '../lib/images'
import { recognizeRegion } from '../lib/ocr'
import { visibleWords } from '../lib/piiMask'
import { pdfPageSource, renderPdfPageAt } from '../lib/pdfSource'
import { joinWords, mergeLineRects, sameLine, selectionFromDrag, sortReadingOrder, wordAtPoint, wordsForSelection } from '../lib/ocrSelect'
import { t as translate, useT } from '../lib/i18n'
import { getLang, useViewMode } from '../lib/prefs'
import { fontStack, lastFontFamily, measureTextWidth, overlayBaseline, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from '../lib/textMetrics'
import { matchFont } from '../lib/fontMatch'
import { estimatedFontSize, fontForWordHeight, matchedFontSize, wordRuns } from '../lib/textMatch'
import { useStore, type RedactToken } from '../store'
import { OverlayTextToolbar } from './TextFormatBar'
import type {
  OcrWord,
  Overlay,
  PageItem,
  PageNumberConfig,
  PiiKind,
  ShapeKind,
  ShapeOverlay,
  SymbolKind,
  SymbolOverlay,
  TextOverlay,
  Tool,
  WatermarkConfig
} from '../types'
import { isStampOverlay } from '../types'

function snapCss(px: number): number {
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  return Math.round(px * dpr) / dpr
}

function snapDeviceSize(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.max(1, snapCss(width)),
    height: Math.max(1, snapCss(height))
  }
}

const ZOOM_REDRAW_DELAY_MS = 150

function PageBitmap({ src, width, height }: { src: string; width: number; height: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<{ src: string; image: HTMLImageElement } | null>(null)
  // Display-only redraw of a PDF page at the shown size; page.imageUrl, OCR and saving keep the raster.
  const sharpRef = useRef<{ src: string; canvas: HTMLCanvasElement } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const targetCanvas = canvas
    let cancelled = false
    let timer = 0
    const abort = new AbortController()
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const bw = Math.max(1, Math.round(width * dpr))
    const bh = Math.max(1, Math.round(height * dpr))
    targetCanvas.width = bw
    targetCanvas.height = bh
    targetCanvas.style.width = `${width}px`
    targetCanvas.style.height = `${height}px`
    if (sharpRef.current?.src !== src) sharpRef.current = null

    function paint(source: CanvasImageSource): void {
      const ctx = targetCanvas.getContext('2d', { alpha: false })
      if (!ctx) return
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(source, 0, 0, bw, bh)
    }

    function draw(image: HTMLImageElement): void {
      if (cancelled) return
      const pdf = pdfPageSource(src)
      // Vector pages are drawn again at exactly the shown size, like a PDF viewer; scans only above the raster.
      const exact = Boolean(pdf && !pdf.scan)
      if (!exact && bw <= image.naturalWidth * 1.05) {
        sharpRef.current = null
        paint(image)
        return
      }
      const sharp = sharpRef.current
      const sharpFits = Boolean(sharp && Math.abs(sharp.canvas.width - bw) <= 2)
      paint(sharp && (sharpFits || sharp.canvas.width > image.naturalWidth) ? sharp.canvas : image)
      if (!pdf || sharpFits || (!exact && sharp && bw <= sharp.canvas.width * 1.05)) return
      timer = window.setTimeout(() => {
        void renderPdfPageAt(pdf, bw, abort.signal).then((next) => {
          if (!next || cancelled) return
          sharpRef.current = { src, canvas: next }
          paint(next)
        })
      }, ZOOM_REDRAW_DELAY_MS)
    }

    const cached = imageRef.current
    if (cached && cached.src === src && cached.image.complete) {
      draw(cached.image)
    } else {
      void loadImage(src).then((image) => {
        imageRef.current = { src, image }
        draw(image)
      })
    }
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      abort.abort()
    }
  }, [src, width, height])

  return <canvas className="page-image" ref={canvasRef} />
}

const RESIZE_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
type ResizeHandle = (typeof RESIZE_HANDLES)[number]

function isEmptyText(overlay: Overlay): overlay is TextOverlay {
  return overlay.type === 'text' && !overlay.text.trim()
}

function makeTextOverlay(opts: {
  x: number
  y: number
  width: number
  height: number
  text: string
  fontSize: number
  fillBg?: boolean
  fitWidth?: boolean
  fontFamily?: string
}): TextOverlay {
  return {
    id: crypto.randomUUID(),
    type: 'text',
    x: opts.x,
    y: opts.y,
    width: opts.width,
    height: opts.height,
    text: opts.text,
    fontSize: opts.fontSize,
    fontFamily: opts.fontFamily ?? lastFontFamily(),
    bold: false,
    color: '#111827',
    fillBg: opts.fillBg ?? false,
    fitWidth: opts.fitWidth
  }
}

function resizeBox(
  orig: { x: number; y: number; width: number; height: number },
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minW: number,
  minH: number,
  pageW: number,
  pageH: number
): { x: number; y: number; width: number; height: number } {
  let left = orig.x
  let top = orig.y
  let right = orig.x + orig.width
  let bottom = orig.y + orig.height
  if (handle.includes('e')) right = orig.x + orig.width + dx
  if (handle.includes('w')) left = orig.x + dx
  if (handle.includes('s')) bottom = orig.y + orig.height + dy
  if (handle.includes('n')) top = orig.y + dy
  if (right - left < minW) {
    if (handle.includes('w')) left = right - minW
    else right = left + minW
  }
  if (bottom - top < minH) {
    if (handle.includes('n')) top = bottom - minH
    else bottom = top + minH
  }
  left = Math.max(0, Math.min(left, pageW - minW))
  top = Math.max(0, Math.min(top, pageH - minH))
  right = Math.max(left + minW, Math.min(pageW, right))
  bottom = Math.max(top + minH, Math.min(pageH, bottom))
  return {
    x: left,
    y: top,
    width: Math.max(minW, right - left),
    height: Math.max(minH, bottom - top)
  }
}

function resizeAspectBox(
  orig: { x: number; y: number; width: number; height: number },
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minSize: number,
  pageW: number,
  pageH: number
): { x: number; y: number; width: number; height: number } {
  const ratio = orig.width / Math.max(1, orig.height)
  const east = handle.includes('e')
  const west = handle.includes('w')
  const south = handle.includes('s')
  const north = handle.includes('n')
  const left = orig.x
  const top = orig.y
  const right = orig.x + orig.width
  const bottom = orig.y + orig.height
  const anchorX = west ? right : left
  const anchorY = north ? bottom : top
  const pointerX = east || west ? (east ? right + dx : left + dx) : (left + right) / 2
  const pointerY = south || north ? (south ? bottom + dy : top + dy) : (top + bottom) / 2
  let width = orig.width
  let height = orig.height
  if ((east || west) && (south || north)) {
    const dw = Math.abs(pointerX - anchorX)
    const dh = Math.abs(pointerY - anchorY)
    if (dw / ratio >= dh) width = dw
    else width = dh * ratio
  } else if (east || west) {
    width = Math.abs(pointerX - anchorX)
  } else {
    width = Math.abs(pointerY - anchorY) * ratio
  }
  width = Math.max(minSize, width)
  height = width / ratio
  let x = west ? anchorX - width : east ? anchorX : orig.x + (orig.width - width) / 2
  let y = north ? anchorY - height : south ? anchorY : orig.y + (orig.height - height) / 2
  if (x < 0) {
    width += x
    height = width / ratio
    x = 0
    if (north) y = anchorY - height
  }
  if (y < 0) {
    height += y
    width = height * ratio
    y = 0
    if (west) x = anchorX - width
  }
  if (x + width > pageW) {
    width = Math.max(minSize, pageW - x)
    height = width / ratio
    if (north) y = anchorY - height
  }
  if (y + height > pageH) {
    height = Math.max(minSize / ratio, pageH - y)
    width = height * ratio
    if (west) x = anchorX - width
  }
  x = Math.max(0, Math.min(x, Math.max(0, pageW - minSize)))
  y = Math.max(0, Math.min(y, Math.max(0, pageH - minSize)))
  width = Math.max(minSize, Math.min(width, pageW - x))
  height = Math.max(minSize / ratio, Math.min(height, pageH - y))
  return { x, y, width, height }
}

function pngSize(dataUrl: string): { width: number; height: number } | null {
  const comma = dataUrl.indexOf(',')
  if (comma < 0 || !dataUrl.slice(0, comma).includes('png')) return null
  try {
    const b64 = dataUrl.slice(comma + 1).replace(/\s/g, '')
    const chunk = b64.slice(0, 48)
    const raw = atob(chunk.slice(0, chunk.length - (chunk.length % 4)))
    if (raw.length < 24 || raw.charCodeAt(0) !== 0x89) return null
    const width = (raw.charCodeAt(16) << 24) | (raw.charCodeAt(17) << 16) | (raw.charCodeAt(18) << 8) | raw.charCodeAt(19)
    const height = (raw.charCodeAt(20) << 24) | (raw.charCodeAt(21) << 16) | (raw.charCodeAt(22) << 8) | raw.charCodeAt(23)
    if (width < 1 || height < 1) return null
    return { width, height }
  } catch {
    return null
  }
}

type Caret = 'start' | 'end'

function focusTextNow(id: string, caret: Caret): boolean {
  const el = document.querySelector<HTMLTextAreaElement>(`.overlay-text[data-overlay-id="${id}"]`)
  if (!el) return false
  el.focus()
  const n = el.value.length
  if (caret === 'end') el.setSelectionRange(n, n)
  return document.activeElement === el
}

function focusTextField(id: string, caret: Caret = 'start'): void {
  window.setTimeout(() => focusTextNow(id, caret), 30)
}

function textOverlayStyle(overlay: TextOverlay, scale: number) {
  return {
    fontSize: `${Math.max(8, overlay.fontSize * scale)}px`,
    color: overlay.color,
    fontFamily: fontStack(overlay.fontFamily),
    fontWeight: overlay.bold ? 700 : 400,
    textAlign: overlay.align ?? ('left' as const),
    whiteSpace: overlay.fitWidth ? ('nowrap' as const) : undefined,
    padding: `${TEXT_PAD_Y * scale}px ${TEXT_PAD_X * scale}px`,
    lineHeight: TEXT_LINE_HEIGHT
  }
}

function sameWordBox(a: OcrWord, b: OcrWord): boolean {
  return a.text === b.text && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function clampOverlayPos(overlay: Overlay, x: number, y: number, pageW: number, pageH: number) {
  return {
    x: Math.max(0, Math.min(x, Math.max(0, pageW - overlay.width))),
    y: Math.max(0, Math.min(y, Math.max(0, pageH - overlay.height)))
  }
}

function OverlayTextEditor({
  overlay,
  editing,
  style,
  onChange,
  onKeyDown,
  onFocus,
  onEdgePointerDown
}: {
  overlay: TextOverlay
  editing: boolean
  style: ReturnType<typeof textOverlayStyle>
  onChange: (text: string) => void
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onFocus?: () => void
  onEdgePointerDown?: (event: React.PointerEvent<HTMLTextAreaElement>) => void
}) {
  const EDGE_GRAB = 6
  const onEdge = (event: React.PointerEvent<HTMLTextAreaElement>): boolean => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width < EDGE_GRAB * 3 || rect.height < EDGE_GRAB * 3) return false
    const lx = event.clientX - rect.left
    const ly = event.clientY - rect.top
    return lx <= EDGE_GRAB || lx >= rect.width - EDGE_GRAB || ly <= EDGE_GRAB || ly >= rect.height - EDGE_GRAB
  }
  return (
    <textarea
      data-overlay-id={overlay.id}
      className="overlay-text"
      value={overlay.text}
      readOnly={!editing}
      spellCheck={false}
      style={style}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onPointerMove={(event) => {
        event.currentTarget.style.cursor = editing && onEdge(event) ? 'move' : ''
      }}
      onPointerLeave={(event) => {
        event.currentTarget.style.cursor = ''
      }}
      onPointerDown={(event) => {
        if (!editing) return
        if (onEdge(event) && onEdgePointerDown) {
          onEdgePointerDown(event)
          return
        }
        event.stopPropagation()
      }}
    />
  )
}

const MODE_PILL_KEYS: Partial<Record<Tool, { label: string; desc: string }>> = {
  text: { label: 'canvas.mode.text.label', desc: 'canvas.mode.text.desc' },
  sign: { label: 'canvas.mode.sign.label', desc: 'canvas.mode.sign.desc' },
  redact: { label: 'canvas.mode.redact.label', desc: 'canvas.mode.redact.desc' },
  mask: { label: 'canvas.mode.mask.label', desc: 'canvas.mode.mask.desc' },
  crop: { label: 'canvas.mode.crop.label', desc: 'canvas.mode.crop.desc' },
  regionOcr: { label: 'canvas.mode.regionOcr.label', desc: 'canvas.mode.regionOcr.desc' },
  symbol: { label: 'canvas.mode.symbol.label', desc: 'canvas.mode.symbol.desc' },
  highlight: { label: 'canvas.mode.highlight.label', desc: 'canvas.mode.highlight.desc' },
  shape: { label: 'canvas.mode.shape.label', desc: 'canvas.mode.shape.desc' }
}

const SYMBOL_COLORS = ['#111827', '#1d4ed8', '#dc2626'] as const
const HIGHLIGHT_COLORS = ['#fde047', '#86efac', '#f9a8d4', '#93c5fd'] as const
const SHAPE_COLORS = ['#dc2626', '#1d4ed8', '#111827', '#16a34a'] as const
const STROKE_WIDTHS = [2, 3, 5] as const
const PII_CHIP_KINDS: PiiKind[] = ['rrn', 'phone', 'account', 'bizno', 'email']

function isBoxDrawTool(tool: Tool): boolean {
  return (
    tool === 'text' ||
    tool === 'mask' ||
    tool === 'crop' ||
    tool === 'regionOcr' ||
    tool === 'highlight' ||
    tool === 'shape'
  )
}

function SymbolSvg({ overlay, scale }: { overlay: SymbolOverlay; scale: number }) {
  const w = Math.max(1, overlay.width * scale)
  const h = Math.max(1, overlay.height * scale)
  const sw = Math.max(
    1.5,
    (overlay.strokeWidth ?? Math.max(2, Math.min(overlay.width, overlay.height) * 0.11)) * scale
  )
  const color = overlay.color || '#111827'
  return (
    <svg className="overlay-svg" viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" aria-hidden="true">
      {overlay.symbol === 'check' ? (
        <polyline
          points={`${w * 0.16},${h * 0.54} ${w * 0.42},${h * 0.8} ${w * 0.84},${h * 0.22}`}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : overlay.symbol === 'circle' ? (
        <ellipse
          cx={w / 2}
          cy={h / 2}
          rx={Math.max(1, (w - sw * 1.4) / 2)}
          ry={Math.max(1, (h - sw * 1.4) / 2)}
          fill="none"
          stroke={color}
          strokeWidth={sw}
        />
      ) : (
        <path
          d={`M ${w * 0.2} ${h * 0.2} L ${w * 0.8} ${h * 0.8} M ${w * 0.8} ${h * 0.2} L ${w * 0.2} ${h * 0.8}`}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeLinecap="round"
        />
      )}
    </svg>
  )
}

function ShapeSvg({ overlay, scale }: { overlay: ShapeOverlay; scale: number }) {
  const w = Math.max(1, overlay.width * scale)
  const h = Math.max(1, overlay.height * scale)
  const sw = Math.max(1, (overlay.strokeWidth || 3) * scale)
  const color = overlay.color || '#dc2626'
  const opacity = overlay.opacity ?? 1

  if (overlay.kind === 'rect') {
    const inset = sw / 2
    return (
      <svg className="overlay-svg" viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" aria-hidden="true">
        <rect
          x={inset}
          y={inset}
          width={Math.max(1, w - sw)}
          height={Math.max(1, h - sw)}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeOpacity={opacity}
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  const p1x = (overlay.x1 ?? 0) * w
  const p1y = (overlay.y1 ?? 0.5) * h
  const p2x = (overlay.x2 ?? 1) * w
  const p2y = (overlay.y2 ?? 0.5) * h
  const angle = Math.atan2(p2y - p1y, p2x - p1x)
  const headLen = Math.max(sw * 3.4, Math.min(28 * scale, Math.hypot(p2x - p1x, p2y - p1y) * 0.35))
  const spread = Math.PI / 6
  const h1x = p2x - headLen * Math.cos(angle - spread)
  const h1y = p2y - headLen * Math.sin(angle - spread)
  const h2x = p2x - headLen * Math.cos(angle + spread)
  const h2y = p2y - headLen * Math.sin(angle + spread)

  return (
    <svg
      className="overlay-svg"
      viewBox={`0 0 ${w} ${h}`}
      width="100%"
      height="100%"
      style={{ overflow: 'visible' }}
      aria-hidden="true"
    >
      <line
        x1={p1x}
        y1={p1y}
        x2={p2x}
        y2={p2y}
        stroke={color}
        strokeWidth={sw}
        strokeOpacity={opacity}
        strokeLinecap="round"
      />
      {overlay.kind === 'arrow' ? (
        <polyline
          points={`${h1x},${h1y} ${p2x},${p2y} ${h2x},${h2y}`}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeOpacity={opacity}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  )
}

function WatermarkLayer({
  watermark,
  pageWidth,
  pageHeight,
  scale
}: {
  watermark?: WatermarkConfig
  pageWidth: number
  pageHeight: number
  scale: number
}) {
  const text = watermark?.text.trim()
  if (!watermark || !text) return null
  const factor = watermark.size === 'small' ? 0.055 : watermark.size === 'large' ? 0.135 : 0.09
  const fontSize = Math.max(12, Math.round(Math.min(pageWidth, pageHeight) * factor)) * scale
  const opacity = Math.max(0.05, Math.min(0.95, watermark.opacity))
  const color = watermark.color || '#64748b'

  if (!watermark.tiled) {
    return (
      <div className="watermark-layer" aria-hidden="true">
        <span
          className="watermark-text"
          style={{
            color,
            opacity,
            fontSize,
            fontFamily: fontStack('Malgun Gothic'),
            transform: `rotate(${watermark.angle}deg)`
          }}
        >
          {text}
        </span>
      </div>
    )
  }

  return (
    <div className="watermark-layer" aria-hidden="true">
      <div
        className="watermark-tiled"
        style={{
          color,
          opacity,
          fontSize,
          fontFamily: fontStack('Malgun Gothic'),
          transform: `rotate(${watermark.angle}deg)`
        }}
      >
        {Array.from({ length: 12 }).map((_, idx) => (
          <span key={idx}>{text}</span>
        ))}
      </div>
    </div>
  )
}

function PageNumberLayer({
  config,
  pageIndex,
  totalPages,
  scale
}: {
  config?: PageNumberConfig
  pageIndex: number
  totalPages: number
  scale: number
}) {
  if (!config) return null
  const label = formatPageNumberText(config, pageIndex, totalPages)
  if (!label) return null
  const fontSize = Math.max(10, config.fontSize * 2) * scale
  const mx = 36 * scale
  const my = 26 * scale
  const posStyle: React.CSSProperties =
    config.position === 'bottom-center'
      ? { bottom: my, left: '50%', transform: 'translateX(-50%)' }
      : config.position === 'bottom-right'
        ? { bottom: my, right: mx }
        : config.position === 'bottom-left'
          ? { bottom: my, left: mx }
          : { top: my, right: mx }

  return (
    <div className="page-number-layer" aria-hidden="true">
      <span
        className="page-number-text"
        style={{
          ...posStyle,
          color: config.color || '#334155',
          fontSize,
          fontFamily: fontStack('Malgun Gothic')
        }}
      >
        {label}
      </span>
    </div>
  )
}

function ContinuousPageCard({
  item,
  pageIndex,
  totalPages,
  width,
  height,
  pageNumbers,
  stageEl,
  onSelect
}: {
  item: PageItem
  pageIndex: number
  totalPages: number
  width: number
  height: number
  pageNumbers?: PageNumberConfig
  stageEl: HTMLDivElement | null
  onSelect: () => void
}) {
  const t = useT()
  const cardRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = cardRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true)
      },
      { root: stageEl, rootMargin: '400px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [stageEl])

  const scale = width / Math.max(1, item.width)

  return (
    <div
      ref={cardRef}
      className="continuous-page-card"
      style={{ width, height }}
      onPointerDown={(event) => {
        if (event.button === 0) onSelect()
      }}
      role="button"
      tabIndex={0}
      aria-label={t('page.n', { n: pageIndex + 1 })}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect()
        }
      }}
    >
      <span className="continuous-page-badge" aria-hidden="true">
        {pageIndex + 1} / {totalPages}
      </span>
      {visible ? (
        <>
          <PageBitmap src={item.imageUrl} width={width} height={height} />
          {item.overlays.map((overlay) => {
            if (overlay.type === 'erase') {
              return (
                <div
                  key={overlay.id}
                  className="overlay erase"
                  style={{
                    left: overlay.x * scale,
                    top: overlay.y * scale,
                    width: overlay.width * scale,
                    height: overlay.height * scale,
                    background: overlay.color,
                    pointerEvents: 'none'
                  }}
                />
              )
            }
            if (overlay.type === 'shape') {
              return (
                <div
                  key={overlay.id}
                  className={`overlay shape${overlay.kind === 'highlight' ? ' highlight' : ''}`}
                  style={{
                    left: overlay.x * scale,
                    top: overlay.y * scale,
                    width: overlay.width * scale,
                    height: overlay.height * scale,
                    pointerEvents: 'none'
                  }}
                >
                  {overlay.kind === 'highlight' ? (
                    <div
                      className="shape-highlight-fill"
                      style={{ background: overlay.color, opacity: overlay.opacity ?? 0.38 }}
                    />
                  ) : (
                    <ShapeSvg overlay={overlay} scale={scale} />
                  )}
                </div>
              )
            }
            if (overlay.type === 'symbol') {
              return (
                <div
                  key={overlay.id}
                  className="overlay symbol"
                  style={{
                    left: overlay.x * scale,
                    top: overlay.y * scale,
                    width: overlay.width * scale,
                    height: overlay.height * scale,
                    pointerEvents: 'none'
                  }}
                >
                  <SymbolSvg overlay={overlay} scale={scale} />
                </div>
              )
            }
            if (overlay.type === 'text') {
              if (!overlay.text.trim()) return null
              return (
                <div
                  key={overlay.id}
                  className={`overlay text${overlay.fillBg ? ' fill' : ''}`}
                  style={{
                    left: overlay.x * scale,
                    top: overlay.y * scale,
                    width: overlay.width * scale,
                    height: overlay.height * scale,
                    pointerEvents: 'none',
                    ...textOverlayStyle(overlay, scale)
                  }}
                >
                  {overlay.text}
                </div>
              )
            }
            return (
              <div
                key={overlay.id}
                className="overlay signature"
                style={{
                  left: overlay.x * scale,
                  top: overlay.y * scale,
                  width: overlay.width * scale,
                  height: overlay.height * scale,
                  pointerEvents: 'none'
                }}
              >
                <img src={overlay.dataUrl} alt="" draggable={false} />
              </div>
            )
          })}
          <WatermarkLayer
            watermark={item.watermark}
            pageWidth={item.width}
            pageHeight={item.height}
            scale={scale}
          />
          <PageNumberLayer
            config={pageNumbers}
            pageIndex={pageIndex}
            totalPages={totalPages}
            scale={scale}
          />
        </>
      ) : null}
    </div>
  )
}

/** One 수정하기 edit: the boxes being typed in and the undo point that reverts all of it. */
interface RedactSession {
  pageId: string
  tool: Tool
  ids: string[]
  /** Text each box had when the edit opened; an edit that changes nothing leaves the page untouched. */
  before: Record<string, string>
  /** Null while re-editing an old box until the first change, so a look-only click adds no undo step. */
  token: RedactToken | null
}

interface RegionOcrResult {
  pageId: string
  box: { x: number; y: number; width: number; height: number }
  text: string
}

function wordsInBox(list: OcrWord[], box: { x: number; y: number; width: number; height: number }): OcrWord[] {
  const bx1 = box.x + box.width
  const by1 = box.y + box.height
  return list.filter((word) => {
    const ix = Math.max(0, Math.min(bx1, word.x + word.width) - Math.max(box.x, word.x))
    const iy = Math.max(0, Math.min(by1, word.y + word.height) - Math.max(box.y, word.y))
    const area = Math.max(1, word.width * word.height)
    return (ix * iy) / area >= 0.45
  })
}

interface TextOverlayClip {
  text: string
  fontFamily: string
  fontSize: number
  bold: boolean
  color: string
  fillBg: boolean
  align?: 'left' | 'center' | 'right'
  fitWidth?: boolean
  x: number
  y: number
  width: number
  height: number
  clipboardText: string
  pasteCount: number
}

let textOverlayClip: TextOverlayClip | null = null
let textOverlayPasteUntil = 0

function clearTextOverlayClip(): void {
  textOverlayClip = null
}

function normalizeClipText(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

function pageToLocal(page: PageItem, displayWidth: number, clientX: number, clientY: number, el: DOMRect) {
  const scale = displayWidth / page.width
  return {
    x: (clientX - el.left) / scale,
    y: (clientY - el.top) / scale,
    scale
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  // A text box that is only selected (not being edited) keeps focus read-only; Delete removes the box.
  if (target instanceof HTMLTextAreaElement && target.readOnly) return false
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function writeClipboard(text: string, keepTextClip = false): boolean {
  if (!text) return false
  clearSignatureClipboardMemory()
  if (!keepTextClip) clearTextOverlayClip()
  try {
    if (window.api?.writeClipboard?.(text)) return true
  } catch {
    /* fallback */
  }
  let ok = false
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.left = '-9999px'
    el.style.top = '0'
    document.body.appendChild(el)
    el.focus({ preventScroll: true })
    el.select()
    if (document.execCommand('copy')) ok = true
    el.remove()
  } catch {
    /* fallback */
  }
  void navigator.clipboard?.writeText(text)
  return ok
}

function copyPickedText(text: string): void {
  if (!text || !writeClipboard(text)) return
  const flat = text.replace(/\s+/g, ' ').trim()
  useStore
    .getState()
    .setToast(translate('canvas.copiedText', { text: flat.length > 24 ? `${flat.slice(0, 24)}…` : flat }))
}

function readClipboard(event?: ClipboardEvent): string {
  const fromEvent = event?.clipboardData?.getData('text/plain') ?? ''
  if (fromEvent) return fromEvent
  try {
    const fromApi = window.api?.readClipboard?.() ?? ''
    if (fromApi) return fromApi
  } catch {
    /* fallback */
  }
  return ''
}

let lastPasteAt = 0

function pasteAsOverlay(page: PageItem, text: string, at: { x: number; y: number }): void {
  const trimmed = text.replace(/\r\n/g, '\n')
  if (!trimmed) return
  const now = Date.now()
  if (now - lastPasteAt < 120) return
  lastPasteAt = now
  const x = Math.max(8, Math.min(at.x, page.width - 48))
  const y = Math.max(8, Math.min(at.y, page.height - 32))
  const width = Math.min(Math.max(220, Math.min(page.width * 0.6, trimmed.length * 12)), page.width - x)
  const overlay = makeTextOverlay({
    x,
    y,
    width,
    height: Math.max(36, 22 * 1.35 + 8),
    text: trimmed,
    fontSize: 22
  })
  useStore.getState().addOverlay(page.id, overlay)
}

export function PageCanvas() {
  const t = useT()
  const activeDoc = useStore((s) => s.documents.find((item) => item.id === s.activeDocId))
  const pages = activeDoc?.pages ?? useStore.getState().pages
  const selectedId = useStore((s) => s.selectedId)
  const page = useMemo(
    () => pages.find((item) => item.id === selectedId) ?? pages[0],
    [pages, selectedId]
  )
  const pageIndex = useMemo(
    () => (page ? Math.max(0, pages.findIndex((item) => item.id === page.id)) : 0),
    [pages, page]
  )
  const pageNumbers = activeDoc?.pageNumbers
  const tool = useStore((s) => s.tool)
  const maskColor = useStore((s) => s.maskColor)
  const symbolKind = useStore((s) => s.symbolKind)
  const shapeKind = useStore((s) => s.shapeKind)
  const annotColor = useStore((s) => s.annotColor)
  const highlightColor = useStore((s) => s.highlightColor)
  const strokeWidth = useStore((s) => s.strokeWidth)
  const piiKinds = useStore((s) => s.piiKinds)
  const viewMode = useViewMode()
  const isContinuous = viewMode === 'continuous' && pages.length > 1
  const viewModeRef = useRef(viewMode)
  viewModeRef.current = viewMode
  const isContinuousRef = useRef(isContinuous)
  isContinuousRef.current = isContinuous
  const scrollSelectingRef = useRef<string | null>(null)
  const continuousClickRef = useRef<string | null>(null)
  const selectedOverlayId = useStore((s) => s.selectedOverlayId)
  const selectedOverlayIds = useStore((s) => s.selectedOverlayIds)
  const isMultiSelected = selectedOverlayIds.length > 1
  const pendingSignature = useStore((s) => s.pendingSignature)
  const status = useStore((s) => s.status)
  const zoom = useStore((s) => s.zoom)
  const searchHits = useStore((s) => s.searchHits)
  const searchIndex = useStore((s) => s.searchIndex)
  const stageRef = useRef<HTMLDivElement>(null)
  const currentHitRef = useRef<HTMLDivElement>(null)
  const [fitScale, setFitScale] = useState(1)
  const [hand, setHand] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const drag = useRef<{
    overlayId: string
    ids: string[]
    dx: number
    dy: number
    lastX: number
    lastY: number
    startX: number
    startY: number
    sx: number
    sy: number
    moved: boolean
    fromHandle: boolean
    wasAlreadyMulti: boolean
    historyKey: string
  } | null>(null)
  const resize = useRef<{
    overlayId: string
    handle: ResizeHandle
    startX: number
    startY: number
    orig: { x: number; y: number; width: number; height: number }
  } | null>(null)
  const textDraw = useRef<{ originX: number; originY: number; x: number; y: number; moved: boolean } | null>(null)
  const skipStageClick = useRef(false)
  const spaceHeld = useRef(false)
  const pan = useRef<{ startX: number; startY: number; startScrollLeft: number; startScrollTop: number } | null>(null)
  const didPan = useRef(false)
  const innerRef = useRef<HTMLDivElement>(null)
  const zoomAnchorRef = useRef<{
    pointerX: number
    pointerY: number
    fracX: number
    fracY: number
  } | null>(null)
  const prevViewRef = useRef<{
    pageId: string
    pageWidth: number
    pageHeight: number
    width: number
    height: number
    scrollLeft: number
    scrollTop: number
    innerLeft: number
    innerTop: number
    clientWidth: number
    clientHeight: number
  } | null>(null)
  const lastWheelFlipRef = useRef(0)
  const lastPagePt = useRef({ x: 40, y: 40 })
  const selectDrag = useRef<{ startIndex: number; originX: number; originY: number; moved: boolean } | null>(null)
  const clickRun = useRef({ time: 0, x: 0, y: 0, count: 0 })
  const selTextRef = useRef('')
  const pageRef = useRef(page)
  const toolRef = useRef(tool)
  const [sel, setSel] = useState<{ from: number; to: number; x0?: number; y0?: number; x1?: number; y1?: number } | null>(null)
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const [cropBox, setCropBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const cropBoxRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  cropBoxRef.current = cropBox
  const [regionResult, setRegionResult] = useState<RegionOcrResult | null>(null)
  const regionResultRef = useRef<RegionOcrResult | null>(null)
  regionResultRef.current = regionResult
  const regionOcrNonce = useRef(0)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const menuOpenRef = useRef(false)
  menuOpenRef.current = menu !== null
  const [overlayMenu, setOverlayMenu] = useState<{ overlayId: string; x: number; y: number } | null>(null)
  const overlayMenuOpenRef = useRef(false)
  overlayMenuOpenRef.current = overlayMenu !== null
  const redactRequest = useStore((s) => s.redactRequest)
  const editingIdRef = useRef<string | null>(null)
  const [session, setSession] = useState<RedactSession | null>(null)
  const sessionRef = useRef<RedactSession | null>(null)
  const opening = useRef(false)
  const [hoverIdx, setHoverIdx] = useState(-1)
  const redactOps = useRef<{ open: (list: OcrWord[]) => void; finish: (mode: 'commit' | 'cancel') => void }>({
    open: () => undefined,
    finish: () => undefined
  })
  const selRef = useRef<typeof sel>(null)
  pageRef.current = page
  toolRef.current = tool
  editingIdRef.current = editingId
  sessionRef.current = session
  selRef.current = sel

  const words = useMemo(
    () => (page ? sortReadingOrder(visibleWords(page)) : []),
    [page?.ocrWords, page?.overlays]
  )
  const wordsRef = useRef(words)
  wordsRef.current = words
  const selectedWords = useMemo(() => (sel ? wordsForSelection(words, sel) : []), [sel, words])
  const selectedText = useMemo(() => joinWords(selectedWords), [selectedWords])
  const selRects = useMemo(() => mergeLineRects(selectedWords), [selectedWords])
  selTextRef.current = selectedText

  useEffect(() => {
    setOcrPasteGuard(Boolean(selectedText))
    return () => setOcrPasteGuard(false)
  }, [selectedText])

  const hasPage = Boolean(page)

  useEffect(() => {
    function fit(): void {
      if (!page || !stageRef.current) return
      const stage = stageRef.current
      const inner = innerRef.current
      const prev = prevViewRef.current
      if (prev && inner && prev.pageId === page.id) {
        const sr = stage.getBoundingClientRect()
        const ir = inner.getBoundingClientRect()
        prev.scrollLeft = stage.scrollLeft
        prev.scrollTop = stage.scrollTop
        prev.innerLeft = stage.scrollLeft + (ir.left - sr.left)
        prev.innerTop = stage.scrollTop + (ir.top - sr.top)
        prev.clientWidth = stage.clientWidth
        prev.clientHeight = stage.clientHeight
      }
      const pad = 64
      const maxW = Math.max(240, stage.clientWidth - pad)
      const maxH = Math.max(240, stage.clientHeight - pad)
      setFitScale(Math.min(maxW / page.width, maxH / page.height))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [page?.id, page?.width, page?.height])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    function onStageScroll(): void {
      if (overlayMenuOpenRef.current) setOverlayMenu(null)
      if (menuOpenRef.current) setMenu(null)
      const prev = prevViewRef.current
      if (prev && stage) {
        prev.scrollLeft = stage.scrollLeft
        prev.scrollTop = stage.scrollTop
        prev.clientWidth = stage.clientWidth
        prev.clientHeight = stage.clientHeight
      }
      if (
        !stage ||
        !isContinuousRef.current ||
        drag.current ||
        resize.current ||
        textDraw.current ||
        selectDrag.current ||
        editingIdRef.current ||
        sessionRef.current ||
        pan.current
      ) {
        return
      }
      const sr = stage.getBoundingClientRect()
      const midY = sr.top + sr.height / 2
      const slots = stage.querySelectorAll<HTMLElement>('.continuous-page-slot[data-page-id]')
      let bestId: string | null = null
      let bestDist = Infinity
      for (const slot of slots) {
        const rect = slot.getBoundingClientRect()
        const dist = Math.abs((rect.top + rect.bottom) / 2 - midY)
        if (dist < bestDist) {
          bestDist = dist
          bestId = slot.dataset.pageId ?? null
        }
      }
      if (bestId && bestId !== pageRef.current?.id) {
        scrollSelectingRef.current = bestId
        useStore.getState().selectPage(bestId)
      }
    }

    function onWheel(event: WheelEvent): void {
      if (!stage) return
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const inner = innerRef.current
        const prevW = displayWidthRef.current
        const prevH = displayHeightRef.current
        let candidateAnchor: { pointerX: number; pointerY: number; fracX: number; fracY: number } | null = null
        if (inner && prevW > 0 && prevH > 0) {
          const stageRect = stage.getBoundingClientRect()
          const innerRect = inner.getBoundingClientRect()
          const pointerX = event.clientX - stageRect.left
          const pointerY = event.clientY - stageRect.top
          const innerLeftInScroll = stage.scrollLeft + (innerRect.left - stageRect.left)
          const innerTopInScroll = stage.scrollTop + (innerRect.top - stageRect.top)
          candidateAnchor = {
            pointerX,
            pointerY,
            fracX: (stage.scrollLeft + pointerX - innerLeftInScroll) / prevW,
            fracY: (stage.scrollTop + pointerY - innerTopInScroll) / prevH
          }
        }
        const store = useStore.getState()
        const prevZoom = store.zoom
        if (event.deltaY < 0) store.zoomIn()
        else store.zoomOut()
        if (useStore.getState().zoom !== prevZoom) {
          zoomAnchorRef.current = candidateAnchor
        }
        return
      }

      if (viewModeRef.current === 'continuous') return
      if (event.shiftKey || event.altKey) return
      if (spaceHeld.current || pan.current) return
      if (isTypingTarget(event.target) || editingIdRef.current || sessionRef.current || menuOpenRef.current || overlayMenuOpenRef.current) return
      if (document.querySelector('.modal-backdrop, .pop-menu')) return
      if (stage.scrollHeight > stage.clientHeight + 2) return
      if (Math.abs(event.deltaY) < 4 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      event.preventDefault()
      const now = performance.now()
      if (now - lastWheelFlipRef.current < 220) return
      lastWheelFlipRef.current = now
      useStore.getState().selectAdjacentPage(event.deltaY > 0 ? 1 : -1)
    }

    stage.addEventListener('wheel', onWheel, { passive: false })
    stage.addEventListener('scroll', onStageScroll, { passive: true })
    return () => {
      stage.removeEventListener('wheel', onWheel)
      stage.removeEventListener('scroll', onStageScroll)
    }
  }, [hasPage])

  useEffect(() => {
    function setHandMode(on: boolean): void {
      spaceHeld.current = on
      setHand(on)
      if (!on) {
        pan.current = null
        stageRef.current?.classList.remove('panning')
      }
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      setHandMode(true)
    }

    function onKeyUp(event: KeyboardEvent): void {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (isTypingTarget(event.target) && !spaceHeld.current) return
      event.preventDefault()
      event.stopPropagation()
      setHandMode(false)
    }

    function onBlur(): void {
      setHandMode(false)
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [page?.id])

  useEffect(() => {
    currentHitRef.current?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
  }, [searchIndex, page?.id])

  useEffect(() => {
    setEditingId(null)
  }, [page?.id])

  useEffect(() => {
    setSel(null)
    setMarquee(null)
    setMenu(null)
    setOverlayMenu(null)
    setHoverIdx(-1)
  }, [page?.id, page?.width, page?.height])

  useEffect(() => {
    if (sessionRef.current && (sessionRef.current.tool !== tool || sessionRef.current.pageId !== page?.id)) {
      redactOps.current.finish('commit')
    }
    if (tool !== 'redact') setHoverIdx(-1)
    if ((tool === 'redact' || tool === 'regionOcr') && page) prepareRedact(page)
  }, [tool, page?.id])

  useEffect(() => {
    regionOcrNonce.current += 1
    setRegionResult(null)
  }, [tool, page?.id])

  useEffect(() => {
    if (!session) return
    function onPointerDown(event: PointerEvent): void {
      const current = sessionRef.current
      if (!current) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('.overlay-toolbar')) return
      const box = target?.closest<HTMLElement>('[data-overlay-id]')
      if (box && current.ids.includes(box.dataset.overlayId ?? '')) return
      redactOps.current.finish('commit')
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [session])

  useEffect(() => {
    if (!session || !page || page.id !== session.pageId) return
    if (!session.ids.some((id) => page.overlays.some((item) => item.id === id))) setSession(null)
  }, [session, page])

  useEffect(() => {
    if (!redactRequest || !page || redactRequest.pageId !== page.id || page.ocrWords === undefined) return
    useStore.getState().clearRedactRequest()
    const picked = words.filter((word) => redactRequest.words.some((hit) => sameWordBox(hit, word)))
    if (picked.length > 0) redactOps.current.open(picked)
  }, [redactRequest, page?.id, words])

  useEffect(() => {
    if (tool === 'sign') {
      selectDrag.current = null
      setSel(null)
      setMarquee(null)
      setMenu(null)
    }
  }, [tool])

  useEffect(() => {
    if (tool !== 'text') setEditingId(null)
  }, [tool, page?.id])

  useEffect(() => {
    if (editingId && editingId !== selectedOverlayId) setEditingId(null)
  }, [editingId, selectedOverlayId])

  useEffect(() => {
    if (sel && (sel.from >= words.length || sel.to >= words.length)) setSel(null)
  }, [words.length, sel])

  useEffect(() => {
    if (hand) {
      selectDrag.current = null
      textDraw.current = null
      setMarquee(null)
    }
  }, [hand])

  useEffect(() => {
    if (!menu && !overlayMenu) return
    function close(event: PointerEvent): void {
      if (event.target instanceof Element && event.target.closest('.ctx-menu')) return
      setMenu(null)
      setOverlayMenu(null)
    }
    function closeAll(): void {
      setMenu(null)
      setOverlayMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('resize', closeAll)
    window.addEventListener('blur', closeAll)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('resize', closeAll)
      window.removeEventListener('blur', closeAll)
    }
  }, [menu, overlayMenu])

  useEffect(() => {
    function copySelection(event?: ClipboardEvent | KeyboardEvent): boolean {
      if (isTypingTarget(event?.target ?? null)) return false
      if (toolRef.current === 'sign' || toolRef.current === 'redact') return false
      const text = selTextRef.current
      if (!text) return false
      event?.preventDefault()
      event?.stopPropagation()
      if (event && 'clipboardData' in event) {
        event.clipboardData?.setData('text/plain', text)
      }
      return writeClipboard(text)
    }

    function imageCopyUrl(): string | null {
      if (selTextRef.current) return null
      const current = pageRef.current
      if (!current) return null
      const overlay = current.overlays.find((item) => item.id === useStore.getState().selectedOverlayId)
      if (overlay) return null
      return current.imageUrl
    }

    function copySelectedSignature(event: ClipboardEvent | KeyboardEvent): boolean {
      if (selTextRef.current) return false
      const current = pageRef.current
      if (!current) return false
      const overlay = current.overlays.find((item) => item.id === useStore.getState().selectedOverlayId)
      if (!overlay || !isStampOverlay(overlay)) return false
      if (toolRef.current === 'redact' && selTextRef.current) return false
      const copied = copySignatureClip({
        dataUrl: overlay.dataUrl,
        width: overlay.width,
        height: overlay.height,
        x: overlay.x,
        y: overlay.y,
        stamp: overlay.type === 'image' ? 'image' : 'signature'
      })
      if (!copied) return false
      clearTextOverlayClip()
      event.preventDefault()
      event.stopPropagation()
      return true
    }

    function copySelectedTextOverlay(event: ClipboardEvent | KeyboardEvent): boolean {
      if (selTextRef.current || editingIdRef.current || sessionRef.current) return false
      const current = pageRef.current
      if (!current) return false
      const overlay = current.overlays.find((item) => item.id === useStore.getState().selectedOverlayId)
      if (!overlay || overlay.type !== 'text') return false
      clearSignatureClipboardMemory()
      if (overlay.text) {
        if (event && 'clipboardData' in event) {
          event.clipboardData?.setData('text/plain', overlay.text)
        }
        writeClipboard(overlay.text, true)
      }
      textOverlayClip = {
        text: overlay.text,
        fontFamily: overlay.fontFamily,
        fontSize: overlay.fontSize,
        bold: overlay.bold,
        color: overlay.color,
        fillBg: overlay.fillBg,
        align: overlay.align,
        fitWidth: overlay.fitWidth,
        x: overlay.x,
        y: overlay.y,
        width: overlay.width,
        height: overlay.height,
        clipboardText: overlay.text ? overlay.text : readClipboard(),
        pasteCount: 0
      }
      event.preventDefault()
      event.stopPropagation()
      useStore.getState().setToast(translate('canvas.copiedTextBox'))
      return true
    }

    function pasteTextOverlayClip(current: PageItem | undefined, event?: ClipboardEvent): boolean {
      if (!textOverlayClip || !current) return false
      if (clipboardHasImage()) {
        clearTextOverlayClip()
        return false
      }
      const currentClipText = readClipboard(event)
      if (normalizeClipText(currentClipText) !== normalizeClipText(textOverlayClip.clipboardText)) {
        clearTextOverlayClip()
        return false
      }
      if (Date.now() < textOverlayPasteUntil) return true
      textOverlayPasteUntil = Date.now() + 280
      textOverlayClip.pasteCount += 1
      const width = Math.max(8, Math.min(textOverlayClip.width, current.width))
      const height = Math.max(8, Math.min(textOverlayClip.height, current.height))
      const shift = 16 * textOverlayClip.pasteCount
      const x = Math.max(0, Math.min(textOverlayClip.x + shift, Math.max(0, current.width - width)))
      const y = Math.max(0, Math.min(textOverlayClip.y + shift, Math.max(0, current.height - height)))
      const overlay: TextOverlay = {
        id: crypto.randomUUID(),
        type: 'text',
        x,
        y,
        width,
        height,
        text: textOverlayClip.text,
        fontSize: textOverlayClip.fontSize,
        fontFamily: textOverlayClip.fontFamily,
        bold: textOverlayClip.bold,
        color: textOverlayClip.color,
        fillBg: textOverlayClip.fillBg,
        align: textOverlayClip.align,
        fitWidth: textOverlayClip.fitWidth
      }
      useStore.getState().addOverlay(current.id, overlay)
      return true
    }

    function copySelectedImage(event: ClipboardEvent | KeyboardEvent): boolean {
      const url = imageCopyUrl()
      if (!url) return false
      clearTextOverlayClip()
      event.preventDefault()
      event.stopPropagation()
      void copyImageUrlToClipboard(url)
      return true
    }

    function onCopy(event: ClipboardEvent): void {
      if (isTypingTarget(event.target)) return
      if (copySelection(event)) return
      if (copySelectedSignature(event)) return
      if (copySelectedTextOverlay(event)) return
      copySelectedImage(event)
    }

    function onPaste(event: ClipboardEvent): void {
      if (isTypingTarget(event.target)) return
      if (selTextRef.current) {
        if (toolRef.current === 'redact') {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        const current = pageRef.current
        const text = readClipboard(event)
        if (current && toolRef.current !== 'sign' && text.trim()) {
          event.preventDefault()
          event.stopPropagation()
          pasteAsOverlay(current, text, lastPagePt.current)
          setSel(null)
        }
        return
      }
      if (pasteSignatureClip()) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (toolRef.current !== 'sign' && pasteTextOverlayClip(pageRef.current, event)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const pasted = imageFilesFromPaste(event)
      if (pasted.length > 0) {
        event.preventDefault()
        event.stopPropagation()
        void insertPastedImages(pasted)
        return
      }
      if (clipboardHasImage()) {
        event.preventDefault()
        event.stopPropagation()
        void insertClipboardImage()
        return
      }
      const current = pageRef.current
      const currentTool = toolRef.current
      if (!current || currentTool === 'sign') return
      const text = readClipboard(event)
      if (!text.trim()) return
      event.preventDefault()
      pasteAsOverlay(current, text, lastPagePt.current)
      setSel(null)
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (isTypingTarget(event.target)) return
      const withCmd = event.ctrlKey || event.metaKey
      if (withCmd && (event.code === 'KeyC' || event.key.toLowerCase() === 'c') && !event.shiftKey) {
        if (copySelection(event)) {
          event.stopImmediatePropagation()
          return
        }
        if (copySelectedSignature(event)) {
          event.stopImmediatePropagation()
          return
        }
        if (copySelectedTextOverlay(event)) {
          event.stopImmediatePropagation()
          return
        }
        if (copySelectedImage(event)) event.stopImmediatePropagation()
        return
      }
      if (withCmd && (event.code === 'KeyV' || event.key.toLowerCase() === 'v') && !event.shiftKey) {
        if (selTextRef.current) {
          event.stopImmediatePropagation()
          if (toolRef.current === 'redact') {
            event.preventDefault()
            return
          }
          const current = pageRef.current
          const text = readClipboard()
          if (current && toolRef.current !== 'sign' && text.trim()) {
            event.preventDefault()
            pasteAsOverlay(current, text, lastPagePt.current)
            setSel(null)
          }
          return
        }
        if (pasteSignatureClip()) {
          event.preventDefault()
          event.stopImmediatePropagation()
          return
        }
        if (toolRef.current !== 'sign' && pasteTextOverlayClip(pageRef.current)) {
          event.preventDefault()
          event.stopImmediatePropagation()
          return
        }
        if (clipboardHasImage()) {
          event.preventDefault()
          event.stopImmediatePropagation()
          void insertClipboardImage()
          return
        }
        const current = pageRef.current
        if (!current || toolRef.current === 'sign') return
        const text = readClipboard()
        if (!text.trim()) return
        event.preventDefault()
        event.stopPropagation()
        pasteAsOverlay(current, text, lastPagePt.current)
        setSel(null)
        return
      }
      if (
        (event.key === 'ArrowUp' ||
          event.key === 'ArrowDown' ||
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight') &&
        !withCmd &&
        !event.altKey &&
        !editingIdRef.current &&
        !sessionRef.current &&
        !selTextRef.current &&
        !selRef.current &&
        !document.querySelector('.modal-backdrop, .pop-menu')
      ) {
        const current = pageRef.current
        const overlayIds = useStore.getState().selectedOverlayIds
        if (current && overlayIds.length > 0) {
          event.preventDefault()
          event.stopPropagation()
          const step = event.shiftKey ? 10 : 1
          const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
          const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
          useStore.getState().moveOverlaysBy(current.id, overlayIds, dx, dy, `nudge:${overlayIds.join(',')}`)
          return
        }
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selTextRef.current) {
        event.preventDefault()
        event.stopPropagation()
        setSel(null)
        setMenu(null)
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && !isTypingTarget(event.target)) {
        const current = pageRef.current
        const overlayIds = useStore.getState().selectedOverlayIds
        if (current && overlayIds.length > 0 && !editingIdRef.current) {
          event.preventDefault()
          event.stopPropagation()
          if (overlayIds.length > 1) useStore.getState().removeOverlays(current.id, overlayIds)
          else useStore.getState().removeOverlay(current.id, overlayIds[0])
          return
        }
      }
      if (event.key === 'Escape') {
        if (event.isComposing || event.keyCode === 229) return
        if (editingIdRef.current) {
          event.preventDefault()
          const active = document.activeElement
          if (active instanceof HTMLElement && active.classList.contains('overlay-text')) active.blur()
          setEditingId(null)
          return
        }
        if (regionResultRef.current) {
          event.preventDefault()
          regionOcrNonce.current += 1
          setRegionResult(null)
          return
        }
        // Lets App skip the 선택-mode reset: this Esc only dismisses the selection or menu.
        if (selTextRef.current || menuOpenRef.current || overlayMenuOpenRef.current) event.preventDefault()
        setSel(null)
        setMenu(null)
        setOverlayMenu(null)
      }
    }

    window.addEventListener('copy', onCopy, true)
    window.addEventListener('paste', onPaste)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('copy', onCopy, true)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  const displaySize = useMemo(() => {
    if (!page) return { width: 720, height: 0 }
    const width = Math.max(160, page.width * fitScale * zoom)
    return snapDeviceSize(width, (page.height / page.width) * width)
  }, [page, fitScale, zoom])
  const displayWidth = displaySize.width
  const displayHeight = displaySize.height
  const displayWidthRef = useRef(displayWidth)
  const displayHeightRef = useRef(displayHeight)
  displayWidthRef.current = displayWidth
  displayHeightRef.current = displayHeight

  useLayoutEffect(() => {
    const stage = stageRef.current
    const inner = innerRef.current
    if (!page || !stage || !inner) {
      prevViewRef.current = null
      zoomAnchorRef.current = null
      return
    }

    const prev = prevViewRef.current
    const samePage =
      prev !== null &&
      prev.pageId === page.id &&
      prev.pageWidth === page.width &&
      prev.pageHeight === page.height

    if (!samePage) {
      zoomAnchorRef.current = null
      if (isContinuousRef.current) {
        const fromScroll = scrollSelectingRef.current === page.id
        const fromCardClick = continuousClickRef.current === page.id
        scrollSelectingRef.current = null
        continuousClickRef.current = null
        if (!fromScroll && !fromCardClick) {
          const slot = stage.querySelector<HTMLElement>(
            `.continuous-page-slot[data-page-id="${page.id}"]`
          )
          slot?.scrollIntoView({ block: 'start', behavior: 'auto' })
        }
      } else {
        stage.scrollLeft = 0
        stage.scrollTop = 0
      }
    } else if (prev.width !== displayWidth || prev.height !== displayHeight) {
      const wheelAnchor = zoomAnchorRef.current
      zoomAnchorRef.current = null

      const stageRect = stage.getBoundingClientRect()
      const innerRect = inner.getBoundingClientRect()
      const newInnerLeft = stage.scrollLeft + (innerRect.left - stageRect.left)
      const newInnerTop = stage.scrollTop + (innerRect.top - stageRect.top)

      let pointerX: number
      let pointerY: number
      let fracX: number
      let fracY: number

      if (wheelAnchor) {
        pointerX = wheelAnchor.pointerX
        pointerY = wheelAnchor.pointerY
        fracX = wheelAnchor.fracX
        fracY = wheelAnchor.fracY
      } else {
        pointerX = stage.clientWidth / 2
        pointerY = stage.clientHeight / 2
        fracX = prev.width > 0 ? (prev.scrollLeft + prev.clientWidth / 2 - prev.innerLeft) / prev.width : 0.5
        fracY = prev.height > 0 ? (prev.scrollTop + prev.clientHeight / 2 - prev.innerTop) / prev.height : 0.5
      }

      stage.scrollLeft = Math.max(0, newInnerLeft + fracX * displayWidth - pointerX)
      stage.scrollTop = Math.max(0, newInnerTop + fracY * displayHeight - pointerY)
    }

    const finalStageRect = stage.getBoundingClientRect()
    const finalInnerRect = inner.getBoundingClientRect()
    prevViewRef.current = {
      pageId: page.id,
      pageWidth: page.width,
      pageHeight: page.height,
      width: displayWidth,
      height: displayHeight,
      scrollLeft: stage.scrollLeft,
      scrollTop: stage.scrollTop,
      innerLeft: stage.scrollLeft + (finalInnerRect.left - finalStageRect.left),
      innerTop: stage.scrollTop + (finalInnerRect.top - finalStageRect.top),
      clientWidth: stage.clientWidth,
      clientHeight: stage.clientHeight
    }
  }, [page?.id, page?.width, page?.height, displayWidth, displayHeight])

  useEffect(() => {
    function onMove(event: PointerEvent | MouseEvent): void {
      const current = pageRef.current
      const el = innerRef.current
      if (!current || !el) return
      if (spaceHeld.current || toolRef.current === 'sign') return
      const { x, y } = pageToLocal(
        current,
        displayWidthRef.current,
        event.clientX,
        event.clientY,
        el.getBoundingClientRect()
      )
      lastPagePt.current = { x, y }

      const draw = textDraw.current
      if (draw) {
        if (Math.hypot(x - draw.originX, y - draw.originY) > 3) draw.moved = true
        draw.x = x
        draw.y = y
        if (!draw.moved) return
        setMarquee({
          x: Math.min(draw.originX, x),
          y: Math.min(draw.originY, y),
          width: Math.abs(x - draw.originX),
          height: Math.abs(y - draw.originY)
        })
        return
      }

      const gesture = selectDrag.current
      const list = wordsRef.current
      if (!gesture) return
      if (editingIdRef.current) return
      if (Math.hypot(x - gesture.originX, y - gesture.originY) > 2) gesture.moved = true
      if (!gesture.moved) return
      const next = selectionFromDrag(
        list,
        gesture.originX,
        gesture.originY,
        x,
        y,
        gesture.startIndex
      )
      selRef.current = next
      if (next) {
        setSel(next)
        useStore.getState().selectOverlay(null)
      } else {
        setSel(null)
      }
    }

    function finishTextDraw(): void {
      const draw = textDraw.current
      textDraw.current = null
      setMarquee(null)
      if (!draw?.moved) return
      const current = pageRef.current
      if (!current) return
      const width = Math.abs(draw.x - draw.originX)
      const height = Math.abs(draw.y - draw.originY)
      if (width < 8 && height < 8) return
      const x = Math.max(0, Math.min(draw.originX, draw.x))
      const y = Math.max(0, Math.min(draw.originY, draw.y))
      const clampedW = Math.max(8, Math.min(width, current.width - x))
      const clampedH = Math.max(8, Math.min(height, current.height - y))
      const activeTool = toolRef.current

      if (activeTool === 'mask') {
        useStore.getState().addOverlay(current.id, {
          id: crypto.randomUUID(),
          type: 'erase',
          x,
          y,
          width: clampedW,
          height: clampedH,
          color: useStore.getState().maskColor,
          mask: true
        })
        skipStageClick.current = true
        return
      }
      if (activeTool === 'highlight') {
        useStore.getState().addOverlay(current.id, {
          id: crypto.randomUUID(),
          type: 'shape',
          kind: 'highlight',
          x,
          y,
          width: clampedW,
          height: clampedH,
          color: useStore.getState().highlightColor,
          strokeWidth: 0,
          opacity: 0.38
        })
        skipStageClick.current = true
        return
      }
      if (activeTool === 'shape') {
        const st = useStore.getState()
        const kind = st.shapeKind
        if (kind === 'rect') {
          st.addOverlay(current.id, {
            id: crypto.randomUUID(),
            type: 'shape',
            kind: 'rect',
            x,
            y,
            width: clampedW,
            height: clampedH,
            color: st.annotColor,
            strokeWidth: st.strokeWidth
          })
        } else {
          const pad = Math.max(8, st.strokeWidth * 2)
          let bx = Math.max(0, Math.min(draw.originX, draw.x))
          let by = Math.max(0, Math.min(draw.originY, draw.y))
          let bw = Math.abs(draw.x - draw.originX)
          let bh = Math.abs(draw.y - draw.originY)
          if (bw < pad * 2) {
            const mid = (draw.originX + draw.x) / 2
            bx = Math.max(0, Math.min(mid - pad, current.width - pad * 2))
            bw = Math.min(pad * 2, current.width - bx)
          }
          if (bh < pad * 2) {
            const mid = (draw.originY + draw.y) / 2
            by = Math.max(0, Math.min(mid - pad, current.height - pad * 2))
            bh = Math.min(pad * 2, current.height - by)
          }
          const x1 = Math.max(0, Math.min(1, (draw.originX - bx) / Math.max(1, bw)))
          const y1 = Math.max(0, Math.min(1, (draw.originY - by) / Math.max(1, bh)))
          const x2 = Math.max(0, Math.min(1, (draw.x - bx) / Math.max(1, bw)))
          const y2 = Math.max(0, Math.min(1, (draw.y - by) / Math.max(1, bh)))
          st.addOverlay(current.id, {
            id: crypto.randomUUID(),
            type: 'shape',
            kind,
            x: bx,
            y: by,
            width: Math.max(8, Math.min(bw, current.width - bx)),
            height: Math.max(8, Math.min(bh, current.height - by)),
            color: st.annotColor,
            strokeWidth: st.strokeWidth,
            x1,
            y1,
            x2,
            y2
          })
        }
        skipStageClick.current = true
        return
      }
      if (activeTool === 'crop') {
        if (clampedW >= 24 && clampedH >= 24) {
          setCropBox({ x, y, width: clampedW, height: clampedH })
        }
        skipStageClick.current = true
        return
      }
      if (activeTool === 'regionOcr') {
        skipStageClick.current = true
        const req = ++regionOcrNonce.current
        const box = { x, y, width: clampedW, height: clampedH }
        const targetPageId = current.id
        setRegionResult(null)
        useStore.getState().setToast(translate('canvas.regionOcrScanning'))
        const masks = current.overlays.filter((overlay) => overlay.type === 'erase' && overlay.mask)
        void recognizeRegion(current.imageUrl, { width: current.width, height: current.height }, box, masks).then((text) => {
          if (regionOcrNonce.current !== req || pageRef.current?.id !== targetPageId || toolRef.current !== 'regionOcr') {
            return
          }
          const clean = text.trim()
          if (clean) {
            copyPickedText(clean)
            setRegionResult({ pageId: targetPageId, box, text: clean })
          } else {
            useStore.getState().setToast(translate('canvas.regionOcrEmpty'))
          }
        })
        return
      }
      if (width < 16 && height < 16) return
      const overlay = makeTextOverlay({
        x,
        y,
        width: Math.max(32, Math.min(width, current.width - x)),
        height: Math.max(28, Math.min(height, current.height - y)),
        text: '',
        fontSize: 22
      })
      // A new box is typed into right away; no placeholder and no extra double-click.
      flushSync(() => {
        useStore.getState().addOverlay(current.id, overlay)
        setEditingId(overlay.id)
      })
      if (!focusTextNow(overlay.id, 'end')) focusTextField(overlay.id, 'end')
      skipStageClick.current = true
    }

    function onUp(): void {
      if (textDraw.current) {
        finishTextDraw()
        return
      }
      const gesture = selectDrag.current
      selectDrag.current = null
      setMarquee(null)
      if (!gesture) return
      if (toolRef.current === 'redact' && gesture.startIndex >= 0 && selRef.current) {
        skipStageClick.current = true
        redactOps.current.open(wordsForSelection(wordsRef.current, selRef.current))
        return
      }
      if (toolRef.current === 'select' && selRef.current) {
        copyPickedText(joinWords(wordsForSelection(wordsRef.current, selRef.current)))
      }
      if (gesture.moved || gesture.startIndex >= 0) skipStageClick.current = true
      else if (toolRef.current !== 'text') {
        setSel(null)
        setMenu(null)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  useEffect(() => {
    function pointFromEvent(event: PointerEvent): { x: number; y: number } | null {
      const current = pageRef.current
      const el = innerRef.current
      if (!current || !el) return null
      return pageToLocal(
        current,
        displayWidthRef.current,
        event.clientX,
        event.clientY,
        el.getBoundingClientRect()
      )
    }

    function onMove(event: PointerEvent): void {
      if (spaceHeld.current) return
      const current = pageRef.current
      if (!current) return
      const at = pointFromEvent(event)
      if (!at) return
      lastPagePt.current = { x: at.x, y: at.y }

      if (resize.current) {
        const overlay = current.overlays.find((item) => item.id === resize.current?.overlayId)
        if (!overlay) return
        const box =
          isStampOverlay(overlay) || overlay.type === 'symbol'
            ? resizeAspectBox(
                resize.current.orig,
                resize.current.handle,
                at.x - resize.current.startX,
                at.y - resize.current.startY,
                overlay.type === 'symbol' ? 14 : 24,
                current.width,
                current.height
              )
            : resizeBox(
                resize.current.orig,
                resize.current.handle,
                at.x - resize.current.startX,
                at.y - resize.current.startY,
                overlay.type === 'erase' || overlay.type === 'shape' ? 8 : 32,
                overlay.type === 'text' ? Math.max(20, overlay.fontSize * 1.15) : 8,
                current.width,
                current.height
              )
        skipStageClick.current = true
        useStore.getState().updateOverlay(current.id, { ...overlay, ...box })
        return
      }

      const gesture = drag.current
      if (!gesture) return
      const wasMoved = gesture.moved
      if (!gesture.moved && Math.hypot(event.clientX - gesture.sx, event.clientY - gesture.sy) > 4) {
        gesture.moved = true
      }
      if (!gesture.moved) return
      skipStageClick.current = true
      if (gesture.ids.length > 1) {
        const stepX = wasMoved ? at.x - gesture.lastX : at.x - gesture.startX
        const stepY = wasMoved ? at.y - gesture.lastY : at.y - gesture.startY
        gesture.lastX = at.x
        gesture.lastY = at.y
        if (stepX !== 0 || stepY !== 0) {
          useStore.getState().moveOverlaysBy(current.id, gesture.ids, stepX, stepY, gesture.historyKey)
        }
        return
      }
      const overlay = current.overlays.find((item) => item.id === gesture.overlayId)
      if (!overlay) return
      const next = clampOverlayPos(overlay, at.x - gesture.dx, at.y - gesture.dy, current.width, current.height)
      useStore.getState().updateOverlay(current.id, { ...overlay, x: next.x, y: next.y }, gesture.historyKey)
    }

    function onUp(): void {
      const gesture = drag.current
      drag.current = null
      resize.current = null
      if (gesture && !gesture.moved && gesture.wasAlreadyMulti) {
        useStore.getState().selectOverlay(gesture.overlayId)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  if (!page) return null
  const scale = displayWidth / page.width

  function onStagePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (!spaceHeld.current || !stageRef.current || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pan.current = {
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: stageRef.current.scrollLeft,
      startScrollTop: stageRef.current.scrollTop
    }
    didPan.current = false
    stageRef.current.classList.add('panning')
  }

  function onStagePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    const gesture = pan.current
    const stage = stageRef.current
    if (!gesture || !stage) return
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) didPan.current = true
    stage.scrollLeft = gesture.startScrollLeft - dx
    stage.scrollTop = gesture.startScrollTop - dy
    if (prevViewRef.current) {
      prevViewRef.current.scrollLeft = stage.scrollLeft
      prevViewRef.current.scrollTop = stage.scrollTop
    }
  }

  function onStagePointerUp(): void {
    pan.current = null
    stageRef.current?.classList.remove('panning')
  }

  async function onStageClick(event: React.MouseEvent<HTMLDivElement>): Promise<void> {
    if (!page) return
    if (spaceHeld.current || didPan.current) {
      didPan.current = false
      return
    }
    if (skipStageClick.current) {
      skipStageClick.current = false
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const { x, y } = pageToLocal(page, displayWidth, event.clientX, event.clientY, rect)
    lastPagePt.current = { x, y }
    const state = useStore.getState()
    if (state.tool === 'select') return

    if (state.tool === 'sign' && state.pendingSignature) {
      const natural = pngSize(state.pendingSignature)
      const ratio = natural ? natural.width / natural.height : 2.6
      const width = Math.min(page.width * 0.28, 240)
      const height = width / ratio
      state.addOverlay(page.id, {
        id: crypto.randomUUID(),
        type: 'signature',
        x: Math.max(0, Math.min(x - width / 2, page.width - width)),
        y: Math.max(0, Math.min(y - height / 2, page.height - height)),
        width,
        height,
        dataUrl: state.pendingSignature
      })
      state.setTool('select')
      return
    }

    if (state.tool === 'symbol') {
      const size = 28
      state.addOverlay(page.id, {
        id: crypto.randomUUID(),
        type: 'symbol',
        symbol: state.symbolKind,
        x: Math.max(0, Math.min(x - size / 2, page.width - size)),
        y: Math.max(0, Math.min(y - size / 2, page.height - size)),
        width: size,
        height: size,
        color: state.annotColor
      })
      return
    }

    if (state.tool === 'text') return
  }

  function onSelectPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (!page) return
    if (editingId) {
      const active = document.activeElement
      if (active instanceof HTMLElement && active.classList.contains('overlay-text')) active.blur()
      setEditingId(null)
      useStore.getState().selectOverlay(null)
    }
    if (spaceHeld.current || hand || tool === 'sign' || tool === 'symbol' || event.button !== 0) return
    const el = innerRef.current
    if (!el) return
    event.preventDefault()
    event.stopPropagation()
    const { x, y } = pageToLocal(page, displayWidth, event.clientX, event.clientY, el.getBoundingClientRect())
    lastPagePt.current = { x, y }
    setMarquee(null)
    if (regionResultRef.current) {
      regionOcrNonce.current += 1
      setRegionResult(null)
    }
    if (isBoxDrawTool(tool)) {
      useStore.getState().selectOverlay(null)
      selectDrag.current = null
      textDraw.current = { originX: x, originY: y, x, y, moved: false }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    // pointerdown always reports detail 0, so clicks in a row are counted here.
    const last = clickRun.current
    const again = event.timeStamp - last.time < 500 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 5
    const clicks = again ? last.count + 1 : 1
    clickRun.current = { time: event.timeStamp, x: event.clientX, y: event.clientY, count: clicks }
    const idx = wordAtPoint(words, x, y)
    if (idx < 0) {
      selectDrag.current = null
      setSel(null)
      setMarquee(null)
      useStore.getState().selectOverlay(null)
      return
    }
    if (clicks >= 3 && tool !== 'redact') {
      let from = idx
      let to = idx
      while (from > 0 && sameLine(words[from - 1], words[from])) from -= 1
      while (to < words.length - 1 && sameLine(words[to], words[to + 1])) to += 1
      selectDrag.current = null
      setSel({ from, to })
      useStore.getState().selectOverlay(null)
      skipStageClick.current = true
      if (tool === 'select') copyPickedText(joinWords(words.slice(from, to + 1)))
      return
    }
    selectDrag.current = { startIndex: idx, originX: x, originY: y, moved: false }
    selRef.current = { from: idx, to: idx }
    setSel({ from: idx, to: idx })
    useStore.getState().selectOverlay(null)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onSelectDoubleClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (!page || spaceHeld.current || tool === 'sign' || tool === 'redact') return
    const el = innerRef.current
    if (!el) return
    event.preventDefault()
    const { x, y } = pageToLocal(page, displayWidth, event.clientX, event.clientY, el.getBoundingClientRect())
    const idx = wordAtPoint(words, x, y)
    if (idx < 0) return
    setSel({ from: idx, to: idx })
    useStore.getState().selectOverlay(null)
  }

  function onOcrPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (isBoxDrawTool(tool) || hand || spaceHeld.current) return
    const el = innerRef.current
    if (!page || !el) return
    const { x, y } = pageToLocal(page, displayWidth, event.clientX, event.clientY, el.getBoundingClientRect())
    const idx = wordAtPoint(words, x, y)
    event.currentTarget.classList.toggle('hit-text', selectDrag.current != null || idx >= 0)
    const nextHover = tool === 'redact' && !selectDrag.current ? idx : -1
    if (nextHover !== hoverIdx) setHoverIdx(nextHover)
  }

  function onOcrPointerLeave(event: React.PointerEvent<HTMLDivElement>): void {
    if (hoverIdx >= 0) setHoverIdx(-1)
    if (selectDrag.current) return
    event.currentTarget.classList.remove('hit-text')
  }

  function onSelectContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    event.preventDefault()
    if (!page || spaceHeld.current || tool === 'sign' || tool === 'redact') return
    const el = innerRef.current
    if (!el) return
    const { x, y } = pageToLocal(page, displayWidth, event.clientX, event.clientY, el.getBoundingClientRect())
    lastPagePt.current = { x, y }
    const idx = wordAtPoint(words, x, y)
    const picked = sel ? wordsForSelection(words, sel) : []
    const hit = idx >= 0 ? words[idx] : undefined
    let current = sel
    if (hit && !picked.includes(hit)) {
      current = { from: idx, to: idx }
      setSel(current)
    }
    const text = current ? joinWords(wordsForSelection(words, current)) : ''
    if (!text) return
    setMenu({ x: event.clientX, y: event.clientY })
  }

  function pagePoint(event: React.PointerEvent): { x: number; y: number } | null {
    const el = innerRef.current
    if (!page || !el) return null
    return pageToLocal(page, displayWidth, event.clientX, event.clientY, el.getBoundingClientRect())
  }

  function onOverlayPointerDown(event: React.PointerEvent, overlay: Overlay, fromHandle = false): void {
    if (spaceHeld.current || event.button !== 0) return
    event.stopPropagation()
    if (!page) return
    if (!fromHandle && editingId === overlay.id) return
    if (!fromHandle && session?.ids.includes(overlay.id)) return
    setSel(null)
    setMenu(null)
    setOverlayMenu(null)
    if (tool === 'redact' && overlay.type === 'text' && !fromHandle) {
      event.preventDefault()
      reopenText(overlay)
      return
    }
    if (event.shiftKey) {
      useStore.getState().selectOverlay(overlay.id, { toggle: true })
      event.preventDefault()
      return
    }
    const currentIds = useStore.getState().selectedOverlayIds
    const alreadyMulti = currentIds.length > 1 && currentIds.includes(overlay.id)
    if (!alreadyMulti) {
      useStore.getState().selectOverlay(overlay.id)
    }
    const dragIds = alreadyMulti ? currentIds : [overlay.id]
    const at = pagePoint(event)
    if (!at) return
    drag.current = {
      overlayId: overlay.id,
      ids: dragIds,
      dx: at.x - overlay.x,
      dy: at.y - overlay.y,
      lastX: at.x,
      lastY: at.y,
      startX: at.x,
      startY: at.y,
      sx: event.clientX,
      sy: event.clientY,
      moved: false,
      fromHandle,
      wasAlreadyMulti: alreadyMulti,
      historyKey: `drag:${dragIds.join(',')}:${Date.now()}`
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function onOverlayContextMenu(event: React.MouseEvent, overlay: Overlay): void {
    event.preventDefault()
    event.stopPropagation()
    if (!page || spaceHeld.current) return
    setMenu(null)
    const store = useStore.getState()
    if (!store.selectedOverlayIds.includes(overlay.id)) {
      store.selectOverlay(overlay.id)
    }
    const menuW = 190
    const menuH = 175
    const x = Math.max(8, Math.min(event.clientX, window.innerWidth - menuW - 8))
    const y = Math.max(8, Math.min(event.clientY, window.innerHeight - menuH - 8))
    setOverlayMenu({ overlayId: overlay.id, x, y })
  }

  function onResizePointerDown(event: React.PointerEvent, overlay: Overlay, handle: ResizeHandle): void {
    if (spaceHeld.current) return
    event.stopPropagation()
    event.preventDefault()
    if (!page) return
    setSel(null)
    setMenu(null)
    useStore.getState().selectOverlay(overlay.id)
    const at = pagePoint(event)
    if (!at) return
    drag.current = null
    skipStageClick.current = true
    resize.current = {
      overlayId: overlay.id,
      handle,
      startX: at.x,
      startY: at.y,
      orig: { x: overlay.x, y: overlay.y, width: overlay.width, height: overlay.height }
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  /** Width that just holds `text` in the box's font, plus padding and room for the caret. */
  function fittedTextWidth(text: string, box: Pick<TextOverlay, 'fontSize' | 'fontFamily' | 'bold'>): number {
    const width = measureTextWidth(text || ' ', box.fontSize, box.fontFamily, box.bold)
    return Math.ceil(width + TEXT_PAD_X * 2 + Math.max(1.5, box.fontSize * 0.06))
  }

  /** Covers the erased glyphs and the text as drawn, and nothing past them. */
  function hugWidth(
    text: string,
    box: Pick<TextOverlay, 'fontSize' | 'fontFamily' | 'bold'>,
    x: number,
    glyphRight: number,
    pageWidth: number
  ): number {
    return Math.max(8, Math.min(pageWidth - x, Math.max(glyphRight - x + TEXT_PAD_X, fittedTextWidth(text, box))))
  }

  function ocrReady(): boolean {
    if (page?.ocrWords !== undefined) return true
    const msg = status.startsWith('글자 인식') && getLang() !== 'en' ? status : t('canvas.ocrScanning')
    useStore.getState().setToast(msg)
    return false
  }

  function runOverlay(run: OcrWord[], target: PageItem, color: string | null): TextOverlay {
    const fontSize = estimatedFontSize(run, target)
    const fontFamily = lastFontFamily()
    const baselineY = Math.max(...run.map((word) => word.y + word.height))
    const glyphLeft = Math.min(...run.map((word) => word.x))
    const glyphRight = Math.max(...run.map((word) => word.x + word.width))
    const y = Math.max(0, baselineY - overlayBaseline({ fontSize, fontFamily, bold: false }))
    const x = Math.max(0, Math.min(glyphLeft - TEXT_PAD_X, target.width - 8))
    const text = joinWords(run)
    const overlay = makeTextOverlay({
      x,
      y,
      width: hugWidth(text, { fontSize, fontFamily, bold: false }, x, glyphRight, target.width),
      height: Math.max(baselineY - y + fontSize * 0.3, fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2),
      text,
      fontSize,
      fontFamily,
      fitWidth: true
    })
    return color ? { ...overlay, color } : overlay
  }

  function focusSession(id: string): void {
    if (!focusTextNow(id, 'end')) focusTextField(id, 'end')
  }

  /** Erases the picked words and opens one prefilled box per run of words, caret at the end. */
  async function openRedact(list: OcrWord[]): Promise<void> {
    if (!page || list.length === 0 || opening.current || !ocrReady()) return
    if (sessionRef.current) finishRedact('commit')
    opening.current = true
    setSel(null)
    setMenu(null)
    setHoverIdx(-1)
    try {
      const source = page
      const { erases, inkColor } = await redactPlan(source, list)
      const latest = useStore.getState().pages.find((item) => item.id === source.id)
      if (!latest || toolRef.current !== 'redact') return
      const runs = wordRuns(list)
      const boxes = runs.map((run) => runOverlay(run, latest, inkColor))
      const last = boxes[boxes.length - 1]
      const next: RedactSession = {
        pageId: source.id,
        tool: 'redact',
        ids: boxes.map((box) => box.id),
        before: Object.fromEntries(boxes.map((box) => [box.id, box.text])),
        token: null
      }
      flushSync(() => {
        next.token = useStore.getState().beginRedactEdit(source.id, [...erases, ...boxes], list, last.id)
        setSession(next)
      })
      focusSession(last.id)
      matchSessionFont(source, runs, next, last.fontFamily)
    } finally {
      opening.current = false
    }
  }

  /** Erases a regionOcr rect and enters a normal 수정하기 edit session prefilled with the recognized text. */
  async function editRegionOcr(result: RegionOcrResult): Promise<void> {
    if (!page || page.id !== result.pageId || opening.current) return
    if (sessionRef.current) finishRedact('commit')
    opening.current = true
    regionOcrNonce.current += 1
    setRegionResult(null)
    setSel(null)
    setMenu(null)
    try {
      const source = page
      const cleanText = result.text.replace(/\r\n/g, '\n').trim()
      if (!cleanText) return
      const syntheticWord: OcrWord = {
        text: cleanText,
        x: result.box.x,
        y: result.box.y,
        width: result.box.width,
        height: result.box.height
      }
      const coveredWords = wordsInBox(source.ocrWords ?? [], result.box)
      const { erases, inkColor } = await redactPlan(source, [syntheticWord])
      const latest = useStore.getState().pages.find((item) => item.id === source.id)
      if (!latest || toolRef.current !== 'regionOcr') return
      const effectiveErases: Overlay[] =
        erases.length > 0
          ? erases
          : [
              {
                id: crypto.randomUUID(),
                type: 'erase',
                x: result.box.x,
                y: result.box.y,
                width: result.box.width,
                height: result.box.height,
                color: '#ffffff'
              }
            ]
      const inkRect = erases[0] ?? result.box
      const lines = cleanText.split('\n')
      const lineCount = Math.max(1, lines.length)
      const fontFamily = lastFontFamily()
      const fontSize =
        coveredWords.length > 0
          ? estimatedFontSize(coveredWords, source)
          : fontForWordHeight(inkRect.height / lineCount, 'win')
      let box: TextOverlay
      if (lineCount === 1) {
        const baselineY =
          coveredWords.length > 0
            ? Math.max(...coveredWords.map((word) => word.y + word.height))
            : inkRect.y + inkRect.height
        const glyphLeft =
          coveredWords.length > 0 ? Math.min(...coveredWords.map((word) => word.x)) : inkRect.x
        const glyphRight =
          coveredWords.length > 0
            ? Math.max(...coveredWords.map((word) => word.x + word.width))
            : inkRect.x + inkRect.width
        const y = Math.max(0, baselineY - overlayBaseline({ fontSize, fontFamily, bold: false }))
        const x = Math.max(0, Math.min(glyphLeft - TEXT_PAD_X, latest.width - 8))
        box = makeTextOverlay({
          x,
          y,
          width: hugWidth(cleanText, { fontSize, fontFamily, bold: false }, x, glyphRight, latest.width),
          height: Math.max(baselineY - y + fontSize * 0.3, fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2),
          text: cleanText,
          fontSize,
          fontFamily,
          fitWidth: true
        })
      } else {
        const x = Math.max(0, Math.min(inkRect.x - TEXT_PAD_X, latest.width - 8))
        const y = Math.max(0, inkRect.y - TEXT_PAD_Y)
        const maxLineW = Math.max(...lines.map((line) => fittedTextWidth(line, { fontSize, fontFamily, bold: false })))
        box = makeTextOverlay({
          x,
          y,
          width: Math.max(32, Math.min(latest.width - x, Math.max(inkRect.width + TEXT_PAD_X * 2, maxLineW))),
          height: Math.max(
            inkRect.height + TEXT_PAD_Y * 2,
            lineCount * fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2
          ),
          text: cleanText,
          fontSize,
          fontFamily,
          fitWidth: false
        })
      }
      if (inkColor) box = { ...box, color: inkColor }
      const next: RedactSession = {
        pageId: source.id,
        tool: 'regionOcr',
        ids: [box.id],
        before: { [box.id]: box.text },
        token: null
      }
      flushSync(() => {
        next.token = useStore
          .getState()
          .beginRedactEdit(source.id, [...effectiveErases, box], coveredWords, box.id)
        setSession(next)
      })
      focusSession(box.id)
      const matchRuns: OcrWord[][] = [
        coveredWords.length > 0
          ? coveredWords
          : [
              {
                text: lines[0] || cleanText,
                x: inkRect.x,
                y: inkRect.y,
                width: inkRect.width,
                height: inkRect.height / lineCount
              }
            ]
      ]
      matchSessionFont(source, matchRuns, next, box.fontFamily)
    } finally {
      opening.current = false
    }
  }

  /**
   * Sets the just-opened boxes to the font and size measured from the erased words' lines,
   * unless the user already changed the box.
   */
  function matchSessionFont(source: PageItem, runs: OcrWord[][], current: RedactSession, opened: string): void {
    window.setTimeout(() => {
      void matchFont(source, runs, opened).then((match) => {
        if (!match || sessionRef.current !== current) return
        const store = useStore.getState()
        const owner = store.documents.flatMap((doc) => doc.pages).find((item) => item.id === current.pageId)
        current.ids.forEach((id, index) => {
          const box = owner?.overlays.find((item) => item.id === id)
          const run = runs[index]
          if (!owner || !run || !box || box.type !== 'text' || box.fontFamily !== opened || box.bold) return
          const fontSize = matchedFontSize(source, run, match.sizes[index])
          console.debug('[fontMatch:size]', JSON.stringify({ source: source.ocrSource, opened: box.fontSize, measured: match.sizes[index], fontSize }))
          if (box.fontFamily === match.family && box.bold === match.bold && fontSize === box.fontSize) return
          const baselineY = box.y + overlayBaseline(box)
          const glyphRight = Math.max(...run.map((word) => word.x + word.width))
          const next: TextOverlay = { ...box, fontFamily: match.family, bold: match.bold, fontSize }
          const lineCount = Math.max(1, next.text.split('\n').length)
          if (lineCount === 1) {
            next.y = Math.max(0, baselineY - overlayBaseline(next))
            next.height = Math.max(baselineY - next.y + next.fontSize * 0.3, next.fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2)
            if (next.fitWidth) next.width = hugWidth(next.text, next, next.x, glyphRight, owner.width)
          } else {
            next.height = Math.max(next.height, lineCount * next.fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2)
          }
          store.updateOverlayQuiet(current.pageId, next)
        })
      })
    }, 0)
  }

  function reopenText(overlay: TextOverlay): void {
    if (!page) return
    if (sessionRef.current) finishRedact('commit')
    const next: RedactSession = {
      pageId: page.id,
      tool,
      ids: [overlay.id],
      before: { [overlay.id]: overlay.text },
      token: null
    }
    flushSync(() => {
      useStore.getState().selectOverlay(overlay.id)
      setSession(next)
    })
    focusSession(overlay.id)
  }

  function sessionTexts(current: RedactSession): TextOverlay[] {
    const owner = useStore.getState().documents.flatMap((doc) => doc.pages).find((item) => item.id === current.pageId)
    return (owner?.overlays ?? []).filter(
      (item): item is TextOverlay => item.type === 'text' && current.ids.includes(item.id)
    )
  }

  /** Enter or a click elsewhere commits (empty boxes leave only the erase); Esc reverts the whole edit. */
  function finishRedact(mode: 'commit' | 'cancel'): void {
    const current = sessionRef.current
    if (!current) return
    sessionRef.current = null
    setSession(null)
    const focused = document.activeElement
    if (focused instanceof HTMLElement && current.ids.includes(focused.dataset.overlayId ?? '')) focused.blur()
    const store = useStore.getState()
    if (store.selectedOverlayId && current.ids.includes(store.selectedOverlayId)) store.selectOverlay(null)
    const boxes = sessionTexts(current)
    const changed = boxes.some((box) => box.text !== current.before[box.id])
    if (mode === 'cancel' || !changed) {
      if (current.token) store.revertRedactEdit(current.token)
      return
    }
    for (const box of boxes) {
      if (!box.text.trim()) store.discardOverlay(current.pageId, box.id)
    }
  }

  redactOps.current = {
    open: (list) => void openRedact(list),
    finish: finishRedact
  }

  function onTextEditKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    const native = event.nativeEvent
    if (native.isComposing || native.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.blur()
      setEditingId(null)
    }
  }

  function onSessionKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    const native = event.nativeEvent
    if (native.isComposing || native.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      finishRedact('cancel')
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.stopPropagation()
      finishRedact('commit')
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ') event.stopPropagation()
  }

  function onTextChange(overlay: TextOverlay, text: string): void {
    if (!page) return
    const current = useStore.getState().pages.find((item) => item.id === page.id)
    const latest = current?.overlays.find((item) => item.id === overlay.id)
    if (!latest || latest.type !== 'text') return
    const width = latest.fitWidth ? Math.max(latest.width, fittedTextWidth(text, latest)) : latest.width
    const next = { ...latest, text, width }
    const active = sessionRef.current
    if (active?.ids.includes(overlay.id)) {
      if (!active.token) active.token = useStore.getState().beginRedactEdit(page.id, [], [], overlay.id)
      useStore.getState().updateOverlayQuiet(page.id, next)
      return
    }
    useStore.getState().updateOverlay(page.id, next)
  }

  useEffect(() => {
    if (tool !== 'crop') setCropBox(null)
  }, [tool, page?.id])

  useEffect(() => {
    if (tool !== 'crop') return
    function onCropKey(event: KeyboardEvent): void {
      if (event.key === 'Enter' && cropBoxRef.current && pageRef.current) {
        event.preventDefault()
        const box = cropBoxRef.current
        const current = pageRef.current
        setCropBox(null)
        void useStore.getState().cropPage(current.id, box)
      }
    }
    window.addEventListener('keydown', onCropKey)
    return () => window.removeEventListener('keydown', onCropKey)
  }, [tool])

  const modePillKey = MODE_PILL_KEYS[tool]
  const modePill = modePillKey ? { label: t(modePillKey.label), desc: t(modePillKey.desc) } : undefined
  const ocrStatus = status.startsWith('글자 인식') && getLang() !== 'en' ? status : t('canvas.ocrScanning')
  const selectedTextOverlay =
    !isMultiSelected && selectedOverlayId
      ? page.overlays.find((item): item is TextOverlay => item.type === 'text' && item.id === selectedOverlayId)
      : undefined
  const selectedAnnotOverlay =
    !isMultiSelected && selectedOverlayId
      ? page.overlays.find(
          (item): item is SymbolOverlay | ShapeOverlay =>
            (item.type === 'symbol' || item.type === 'shape') && item.id === selectedOverlayId
        )
      : undefined

  function pickAnnotColor(nextColor: string): void {
    const store = useStore.getState()
    store.setAnnotColor(nextColor)
    if (selectedAnnotOverlay && (selectedAnnotOverlay.type === 'symbol' || selectedAnnotOverlay.kind !== 'highlight')) {
      store.updateOverlay(page.id, { ...selectedAnnotOverlay, color: nextColor }, `color:${selectedAnnotOverlay.id}`)
    }
  }

  function pickHighlightColor(nextColor: string): void {
    const store = useStore.getState()
    store.setHighlightColor(nextColor)
    if (selectedAnnotOverlay && selectedAnnotOverlay.type === 'shape' && selectedAnnotOverlay.kind === 'highlight') {
      store.updateOverlay(page.id, { ...selectedAnnotOverlay, color: nextColor }, `color:${selectedAnnotOverlay.id}`)
    }
  }

  const hexValue = (value: string, fallback: string): string =>
    /^#[0-9a-f]{6}$/i.test(value) ? value : fallback

  const activeStageInner = (
    <div
      className={`stage-inner${isContinuous ? ' active-continuous' : ''}${tool !== 'sign' && tool !== 'symbol' && !hand ? ' can-select-text' : ''}${isBoxDrawTool(tool) && !hand ? ' draw-text' : ''}${((tool === 'sign' && pendingSignature) || tool === 'symbol') && !hand ? ' place-sign' : ''}`}
      ref={innerRef}
      style={{
        width: displayWidth,
        height: displayHeight
      }}
      onClick={(event) => void onStageClick(event)}
    >
      {isContinuous ? (
        <span className="continuous-page-badge active" aria-hidden="true">
          {pageIndex + 1} / {pages.length}
        </span>
      ) : null}
      <PageBitmap src={page.imageUrl} width={displayWidth} height={displayHeight} />
      {selRects.map((rect, index) => (
        <div
          key={`sel-${index}`}
          className="ocr-sel"
          style={{
            left: rect.x * scale,
            top: rect.y * scale,
            width: rect.width * scale,
            height: rect.height * scale
          }}
        />
      ))}
      {searchHits
        .map((hit, index) => ({ hit, index }))
        .filter(({ hit }) => hit.pageId === page.id)
        .map(({ hit, index }) => (
          <div
            key={hit.id}
            ref={index === searchIndex ? currentHitRef : undefined}
            className={`search-hit ${index === searchIndex ? 'current' : ''}`}
            style={{
              left: hit.x * scale,
              top: hit.y * scale,
              width: hit.width * scale,
              height: hit.height * scale
            }}
          />
        ))}
      {tool === 'redact' && !hand && words[hoverIdx] ? (
        <div
          className="ocr-hover"
          style={{
            left: words[hoverIdx].x * scale - 2,
            top: words[hoverIdx].y * scale - 2,
            width: words[hoverIdx].width * scale + 4,
            height: words[hoverIdx].height * scale + 4
          }}
        />
      ) : null}
      {marquee && marquee.width + marquee.height > 0 ? (
        <div
          className={`ocr-marquee${tool === 'mask' ? ' mask-preview' : ''}${tool === 'crop' ? ' crop-preview' : ''}`}
          style={{
            left: marquee.x * scale,
            top: marquee.y * scale,
            width: marquee.width * scale,
            height: marquee.height * scale,
            ...(tool === 'highlight'
              ? { background: highlightColor, opacity: 0.45, borderColor: highlightColor }
              : tool === 'shape'
                ? { borderColor: annotColor, background: 'transparent' }
                : {})
          }}
        />
      ) : null}
      {tool === 'crop' && cropBox ? (
        <div
          className="crop-frame"
          style={{
            left: cropBox.x * scale,
            top: cropBox.y * scale,
            width: cropBox.width * scale,
            height: cropBox.height * scale
          }}
        />
      ) : null}
      {tool === 'regionOcr' && regionResult && regionResult.pageId === page.id ? (
        <div
          className="region-ocr-box"
          style={{
            left: regionResult.box.x * scale,
            top: regionResult.box.y * scale,
            width: regionResult.box.width * scale,
            height: regionResult.box.height * scale
          }}
        />
      ) : null}
      {tool !== 'sign' && tool !== 'symbol' && !hand ? (
        <div
          className="ocr-layer"
          onPointerDown={onSelectPointerDown}
          onPointerMove={onOcrPointerMove}
          onPointerLeave={onOcrPointerLeave}
          onDoubleClick={onSelectDoubleClick}
          onContextMenu={onSelectContextMenu}
        />
      ) : null}
      {page.overlays.map((overlay) => {
        const selected = selectedOverlayIds.includes(overlay.id)
        const multiClass = selected && isMultiSelected ? ' multi-selected' : ''
        const showSingleChrome = selected && !isMultiSelected
        const empty = overlay.type === 'text' && isEmptyText(overlay)
        if (overlay.type === 'text') {
          const inSession = session?.ids.includes(overlay.id) ?? false
          const editing = editingId === overlay.id || inSession
          const typeStyle = textOverlayStyle(overlay, scale)
          return (
            <div
              key={overlay.id}
              data-overlay-id={overlay.id}
              className={`overlay text ${overlay.fillBg ? 'fill' : ''} ${selected ? 'selected' : ''}${multiClass} ${empty ? 'empty' : ''} ${editing ? 'editing' : ''} ${tool === 'redact' && !inSession ? 'redact-target' : ''}`}
              style={{
                left: overlay.x * scale,
                top: overlay.y * scale,
                width: overlay.width * scale,
                height: overlay.height * scale,
                pointerEvents: 'auto'
              }}
              onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
              onClick={(event) => event.stopPropagation()}
              onContextMenu={(event) => onOverlayContextMenu(event, overlay)}
              onDoubleClick={(event) => {
                event.stopPropagation()
                if (tool === 'redact') return
                setEditingId(overlay.id)
                focusTextField(overlay.id)
              }}
            >
              <OverlayTextEditor
                overlay={overlay}
                editing={editing}
                style={typeStyle}
                onChange={(text) => onTextChange(overlay, text)}
                onKeyDown={inSession ? onSessionKeyDown : onTextEditKeyDown}
                onFocus={inSession ? () => useStore.getState().selectOverlay(overlay.id) : undefined}
                onEdgePointerDown={(event) => onOverlayPointerDown(event, overlay, true)}
              />
              {showSingleChrome
                ? RESIZE_HANDLES.map((handle) => (
                    <span
                      key={handle}
                      className={`resize-handle ${handle}`}
                      onPointerDown={(event) => onResizePointerDown(event, overlay, handle)}
                    />
                  ))
                : null}
            </div>
          )
        }
        if (overlay.type === 'erase') {
          return (
            <div
              key={overlay.id}
              data-overlay-id={overlay.id}
              className={`overlay erase ${selected ? 'selected' : ''}${multiClass}`}
              style={{
                left: overlay.x * scale,
                top: overlay.y * scale,
                width: overlay.width * scale,
                height: overlay.height * scale,
                background: overlay.color,
                pointerEvents: 'auto'
              }}
              onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
              onClick={(event) => event.stopPropagation()}
              onContextMenu={(event) => onOverlayContextMenu(event, overlay)}
            >
              {showSingleChrome ? (
                <button
                  type="button"
                  className="overlay-delete"
                  title={t('canvas.deleteMask')}
                  aria-label={t('canvas.deleteMask')}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    useStore.getState().removeOverlay(page.id, overlay.id)
                  }}
                >
                  {t('common.delete')}
                </button>
              ) : null}
              {showSingleChrome
                ? RESIZE_HANDLES.map((handle) => (
                    <span
                      key={handle}
                      className={`resize-handle ${handle}`}
                      onPointerDown={(event) => onResizePointerDown(event, overlay, handle)}
                    />
                  ))
                : null}
            </div>
          )
        }
        if (overlay.type === 'shape') {
          const isHighlight = overlay.kind === 'highlight'
          const delLabel = isHighlight ? t('canvas.deleteHighlight') : t('canvas.deleteShape')
          return (
            <div
              key={overlay.id}
              data-overlay-id={overlay.id}
              className={`overlay shape${isHighlight ? ' highlight' : ''}${selected ? ' selected' : ''}${multiClass}`}
              style={{
                left: overlay.x * scale,
                top: overlay.y * scale,
                width: overlay.width * scale,
                height: overlay.height * scale,
                pointerEvents: 'auto'
              }}
              onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
              onClick={(event) => event.stopPropagation()}
              onContextMenu={(event) => onOverlayContextMenu(event, overlay)}
            >
              {showSingleChrome ? (
                <button
                  type="button"
                  className="overlay-delete"
                  title={delLabel}
                  aria-label={delLabel}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    useStore.getState().removeOverlay(page.id, overlay.id)
                  }}
                >
                  {t('common.delete')}
                </button>
              ) : null}
              {isHighlight ? (
                <div
                  className="shape-highlight-fill"
                  style={{ background: overlay.color, opacity: overlay.opacity ?? 0.38 }}
                />
              ) : (
                <ShapeSvg overlay={overlay} scale={scale} />
              )}
              {showSingleChrome
                ? RESIZE_HANDLES.map((handle) => (
                    <span
                      key={handle}
                      className={`resize-handle ${handle}`}
                      onPointerDown={(event) => onResizePointerDown(event, overlay, handle)}
                    />
                  ))
                : null}
            </div>
          )
        }
        if (overlay.type === 'symbol') {
          return (
            <div
              key={overlay.id}
              data-overlay-id={overlay.id}
              className={`overlay symbol${selected ? ' selected' : ''}${multiClass}`}
              style={{
                left: overlay.x * scale,
                top: overlay.y * scale,
                width: overlay.width * scale,
                height: overlay.height * scale,
                pointerEvents: 'auto'
              }}
              onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
              onClick={(event) => event.stopPropagation()}
              onContextMenu={(event) => onOverlayContextMenu(event, overlay)}
            >
              {showSingleChrome ? (
                <button
                  type="button"
                  className="overlay-delete"
                  title={t('canvas.deleteSymbol')}
                  aria-label={t('canvas.deleteSymbol')}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    useStore.getState().removeOverlay(page.id, overlay.id)
                  }}
                >
                  {t('common.delete')}
                </button>
              ) : null}
              <SymbolSvg overlay={overlay} scale={scale} />
              {showSingleChrome
                ? (['nw', 'ne', 'se', 'sw'] as const).map((handle) => (
                    <span
                      key={handle}
                      className={`resize-handle ${handle}`}
                      onPointerDown={(event) => onResizePointerDown(event, overlay, handle)}
                    />
                  ))
                : null}
            </div>
          )
        }
        const stampDelLabel = overlay.type === 'image' ? t('canvas.deleteImage') : t('canvas.deleteSignature')
        return (
          <div
            key={overlay.id}
            data-overlay-id={overlay.id}
            className={`overlay signature ${selected ? 'selected' : ''}${multiClass}`}
            style={{
              left: overlay.x * scale,
              top: overlay.y * scale,
              width: overlay.width * scale,
              height: overlay.height * scale,
              pointerEvents: 'auto'
            }}
            onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
            onClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => onOverlayContextMenu(event, overlay)}
          >
            {showSingleChrome ? (
              <button
                type="button"
                className="overlay-delete"
                title={stampDelLabel}
                aria-label={stampDelLabel}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  useStore.getState().removeOverlay(page.id, overlay.id)
                }}
              >
                {t('common.delete')}
              </button>
            ) : null}
            <img
              src={overlay.dataUrl}
              alt={overlay.type === 'image' ? t('canvas.altImage') : t('canvas.altSignature')}
              draggable={false}
            />
            {showSingleChrome
              ? RESIZE_HANDLES.map((handle) => (
                  <span
                    key={handle}
                    className={`resize-handle ${handle}`}
                    onPointerDown={(event) => onResizePointerDown(event, overlay, handle)}
                  />
                ))
              : null}
          </div>
        )
      })}
      <WatermarkLayer
        watermark={page.watermark}
        pageWidth={page.width}
        pageHeight={page.height}
        scale={scale}
      />
      <PageNumberLayer
        config={pageNumbers}
        pageIndex={pageIndex}
        totalPages={pages.length}
        scale={scale}
      />
      {tool === 'regionOcr' && regionResult && regionResult.pageId === page.id
        ? (() => {
            const boxTop = regionResult.box.y * scale
            const boxBottom = (regionResult.box.y + regionResult.box.height) * scale
            const barH = 38
            const flipAbove = boxBottom + 8 + barH > displayHeight && boxTop > barH + 8
            const barLeft = Math.max(0, Math.min(regionResult.box.x * scale, Math.max(0, displayWidth - 360)))
            const flat = regionResult.text.replace(/\s+/g, ' ').trim()
            return (
              <div
                className={`region-ocr-bar${flipAbove ? ' above' : ''}`}
                style={{
                  left: barLeft,
                  top: flipAbove ? boxTop - 6 : boxBottom + 6
                }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <span className="region-ocr-text" title={regionResult.text}>
                  {flat}
                </span>
                <button
                  type="button"
                  className="region-ocr-edit"
                  title={t('canvas.editInlineTitle')}
                  onClick={() => void editRegionOcr(regionResult)}
                >
                  {t('canvas.editInline')}
                </button>
                <button
                  type="button"
                  title={t('canvas.copyOcrAgain')}
                  onClick={() => copyPickedText(regionResult.text)}
                >
                  {t('canvas.copy')}
                </button>
                <button
                  type="button"
                  className="region-ocr-close"
                  title={t('search.closeTitle')}
                  aria-label={t('common.close')}
                  onClick={() => {
                    regionOcrNonce.current += 1
                    setRegionResult(null)
                  }}
                >
                  ×
                </button>
              </div>
            )
          })()
        : null}
    </div>
  )

  return (
    <>
    <div
      className={`stage${hand ? ' hand' : ''}`}
      ref={stageRef}
      onPointerDown={onStagePointerDown}
      onPointerMove={onStagePointerMove}
      onPointerUp={onStagePointerUp}
      onPointerCancel={onStagePointerUp}
    >
      {isContinuous ? (
        <div className="stage-sizer continuous">
          {pages.map((item, idx) => {
            if (item.id === page.id) {
              return (
                <div key={item.id} className="continuous-page-slot active" data-page-id={item.id}>
                  {activeStageInner}
                </div>
              )
            }
            const itemW = Math.max(160, item.width * fitScale * zoom)
            const itemSize = snapDeviceSize(itemW, (item.height / Math.max(1, item.width)) * itemW)
            return (
              <div key={item.id} className="continuous-page-slot" data-page-id={item.id}>
                <ContinuousPageCard
                  item={item}
                  pageIndex={idx}
                  totalPages={pages.length}
                  width={itemSize.width}
                  height={itemSize.height}
                  pageNumbers={pageNumbers}
                  stageEl={stageRef.current}
                  onSelect={() => {
                    continuousClickRef.current = item.id
                    useStore.getState().selectPage(item.id)
                  }}
                />
              </div>
            )
          })}
        </div>
      ) : (
        <div className="stage-sizer">{activeStageInner}</div>
      )}
      {menu ? (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const text = selTextRef.current
              if (text) writeClipboard(text)
              setMenu(null)
            }}
          >
            {t('canvas.copy')}
          </button>
        </div>
      ) : null}
      {overlayMenu ? (
        <div
          className="ctx-menu"
          style={{ left: overlayMenu.x, top: overlayMenu.y }}
          role="menu"
          aria-label={t('overlayMenu.ariaLabel')}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = overlayMenu.overlayId
              setOverlayMenu(null)
              useStore.getState().duplicateOverlay(page.id, id)
            }}
          >
            {t('overlayMenu.duplicate')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = overlayMenu.overlayId
              setOverlayMenu(null)
              useStore.getState().bringOverlayToFront(page.id, id)
            }}
          >
            {t('overlayMenu.bringToFront')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = overlayMenu.overlayId
              setOverlayMenu(null)
              useStore.getState().sendOverlayToBack(page.id, id)
            }}
          >
            {t('overlayMenu.sendToBack')}
          </button>
          <div className="ctx-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              const id = overlayMenu.overlayId
              const ids = useStore.getState().selectedOverlayIds
              setOverlayMenu(null)
              if (ids.length > 1) useStore.getState().removeOverlays(page.id, ids)
              else useStore.getState().removeOverlay(page.id, id)
            }}
          >
            {t('overlayMenu.delete')}
          </button>
        </div>
      ) : null}
    </div>
      {selectedTextOverlay ? (
        <OverlayTextToolbar key={`tb-${selectedTextOverlay.id}`} overlay={selectedTextOverlay} docked />
      ) : modePill && (tool !== 'sign' || pendingSignature) ? (
        <div className="mode-bar" role="status">
          <strong>{modePill.label}</strong>
          <span className="mode-bar-desc">{tool === 'redact' && page.ocrWords === undefined ? ocrStatus : modePill.desc}</span>
          {tool === 'mask' ? (
            <>
              <button
                type="button"
                className={maskColor === '#111111' ? 'active' : ''}
                onClick={() => useStore.getState().setMaskColor('#111111')}
              >
                {t('color.black')}
              </button>
              <button
                type="button"
                className={maskColor === '#ffffff' ? 'active' : ''}
                onClick={() => useStore.getState().setMaskColor('#ffffff')}
              >
                {t('color.white')}
              </button>
              <span className="mode-bar-group" role="group" aria-label={t('canvas.maskAutoGroup')}>
                {PII_CHIP_KINDS.map((kind) => {
                  const active = piiKinds.includes(kind)
                  return (
                    <button
                      key={kind}
                      type="button"
                      className={`pii-chip${active ? ' active' : ''}`}
                      aria-pressed={active}
                      onClick={() => useStore.getState().togglePiiKind(kind)}
                    >
                      {t(`pii.short.${kind}`)}
                    </button>
                  )
                })}
                <button
                  type="button"
                  className="mode-bar-accent"
                  disabled={piiKinds.length === 0}
                  title={t('canvas.maskCurrentPageTitle')}
                  aria-label={t('canvas.maskCurrentPageTitle')}
                  onClick={() => void useStore.getState().maskPii({ scope: 'current' })}
                >
                  {t('canvas.maskCurrentPage')}
                </button>
                <button
                  type="button"
                  disabled={piiKinds.length === 0}
                  title={t('canvas.maskAllPagesTitle')}
                  aria-label={t('canvas.maskAllPagesTitle')}
                  onClick={() => void useStore.getState().maskPii({ scope: 'all' })}
                >
                  {t('canvas.maskAllPages')}
                </button>
              </span>
            </>
          ) : null}
          {tool === 'symbol' ? (
            <>
              <span className="mode-bar-group" role="group" aria-label={t('canvas.symbolKind')}>
                {(
                  [
                    ['check', '✓'],
                    ['circle', '○'],
                    ['cross', '✕']
                  ] as Array<[SymbolKind, string]>
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={symbolKind === kind ? 'active' : ''}
                    aria-pressed={symbolKind === kind}
                    onClick={() => useStore.getState().setSymbolKind(kind)}
                  >
                    {label}
                  </button>
                ))}
              </span>
              <span className="mode-bar-group mode-bar-colors" role="group" aria-label={t('canvas.symbolColor')}>
                {SYMBOL_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`mode-color-dot${annotColor.toLowerCase() === color ? ' active' : ''}`}
                    style={{ background: color }}
                    title={t('canvas.colorSwatch', { color })}
                    aria-label={color}
                    aria-pressed={annotColor.toLowerCase() === color}
                    onClick={() => pickAnnotColor(color)}
                  />
                ))}
                <input
                  type="color"
                  className={`mode-color-picker${!(SYMBOL_COLORS as readonly string[]).includes(annotColor.toLowerCase()) ? ' active' : ''}`}
                  title={t('canvas.pickColor', { color: annotColor })}
                  aria-label={t('canvas.symbolColor')}
                  value={hexValue(annotColor, '#111827')}
                  onChange={(event) => pickAnnotColor(event.target.value)}
                />
              </span>
            </>
          ) : null}
          {tool === 'highlight' ? (
            <span className="mode-bar-group mode-bar-colors" role="group" aria-label={t('canvas.highlightColor')}>
              {HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`mode-color-dot${highlightColor.toLowerCase() === color ? ' active' : ''}`}
                  style={{ background: color }}
                  title={t('canvas.colorSwatch', { color })}
                  aria-label={color}
                  aria-pressed={highlightColor.toLowerCase() === color}
                  onClick={() => pickHighlightColor(color)}
                />
              ))}
              <input
                type="color"
                className={`mode-color-picker${!(HIGHLIGHT_COLORS as readonly string[]).includes(highlightColor.toLowerCase()) ? ' active' : ''}`}
                title={t('canvas.pickColor', { color: highlightColor })}
                aria-label={t('canvas.highlightColor')}
                value={hexValue(highlightColor, '#fde047')}
                onChange={(event) => pickHighlightColor(event.target.value)}
              />
            </span>
          ) : null}
          {tool === 'shape' ? (
            <>
              <span className="mode-bar-group" role="group" aria-label={t('canvas.shapeKind')}>
                {(
                  [
                    ['rect', t('shape.rect')],
                    ['arrow', t('shape.arrow')],
                    ['line', t('shape.line')]
                  ] as Array<[Exclude<ShapeKind, 'highlight'>, string]>
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={shapeKind === kind ? 'active' : ''}
                    aria-pressed={shapeKind === kind}
                    onClick={() => useStore.getState().setShapeKind(kind)}
                  >
                    {label}
                  </button>
                ))}
              </span>
              <span className="mode-bar-group mode-bar-colors" role="group" aria-label={t('canvas.shapeColor')}>
                {SHAPE_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`mode-color-dot${annotColor.toLowerCase() === color ? ' active' : ''}`}
                    style={{ background: color }}
                    title={t('canvas.colorSwatch', { color })}
                    aria-label={color}
                    aria-pressed={annotColor.toLowerCase() === color}
                    onClick={() => pickAnnotColor(color)}
                  />
                ))}
                <input
                  type="color"
                  className={`mode-color-picker${!(SHAPE_COLORS as readonly string[]).includes(annotColor.toLowerCase()) ? ' active' : ''}`}
                  title={t('canvas.pickColor', { color: annotColor })}
                  aria-label={t('canvas.shapeColor')}
                  value={hexValue(annotColor, '#dc2626')}
                  onChange={(event) => pickAnnotColor(event.target.value)}
                />
              </span>
              <span className="mode-bar-group" role="group" aria-label={t('canvas.strokeWidth')}>
                {STROKE_WIDTHS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={strokeWidth === w ? 'active' : ''}
                    aria-pressed={strokeWidth === w}
                    onClick={() => useStore.getState().setStrokeWidth(w)}
                  >
                    {w}px
                  </button>
                ))}
              </span>
            </>
          ) : null}
          {tool === 'crop' ? (
            <button
              type="button"
              className="mode-bar-accent"
              disabled={!cropBox}
              onClick={() => {
                if (!cropBox) return
                const box = cropBox
                setCropBox(null)
                void useStore.getState().cropPage(page.id, box)
              }}
            >
              {t('canvas.applyCrop')} <kbd>Enter</kbd>
            </button>
          ) : null}
          <button type="button" title={t('canvas.exitModeTitle')} onClick={() => useStore.getState().setTool('select')}>
            {t('canvas.exitMode')} <kbd>Esc</kbd>
          </button>
        </div>
      ) : selectedAnnotOverlay ? (
        <div className="mode-bar" role="status">
          <strong>
            {selectedAnnotOverlay.type === 'symbol'
              ? t('canvas.mode.symbol.label')
              : selectedAnnotOverlay.kind === 'highlight'
                ? t('shape.highlight')
                : t('canvas.mode.shape.label')}
          </strong>
          <span className="mode-bar-group mode-bar-colors" role="group" aria-label={t('canvas.changeColor')}>
            {(selectedAnnotOverlay.type === 'symbol'
              ? SYMBOL_COLORS
              : selectedAnnotOverlay.kind === 'highlight'
                ? HIGHLIGHT_COLORS
                : SHAPE_COLORS
            ).map((color) => (
              <button
                key={color}
                type="button"
                className={`mode-color-dot${selectedAnnotOverlay.color.toLowerCase() === color ? ' active' : ''}`}
                style={{ background: color }}
                title={t('canvas.colorSwatch', { color })}
                aria-label={color}
                onClick={() =>
                  selectedAnnotOverlay.type === 'shape' && selectedAnnotOverlay.kind === 'highlight'
                    ? pickHighlightColor(color)
                    : pickAnnotColor(color)
                }
              />
            ))}
            <input
              type="color"
              className="mode-color-picker"
              title={t('canvas.pickColor', { color: selectedAnnotOverlay.color })}
              aria-label={t('canvas.changeColor')}
              value={hexValue(selectedAnnotOverlay.color, '#111827')}
              onChange={(event) =>
                selectedAnnotOverlay.type === 'shape' && selectedAnnotOverlay.kind === 'highlight'
                  ? pickHighlightColor(event.target.value)
                  : pickAnnotColor(event.target.value)
              }
            />
          </span>
          <button
            type="button"
            onClick={() => useStore.getState().removeOverlay(page.id, selectedAnnotOverlay.id)}
          >
            {t('common.delete')}
          </button>
        </div>
      ) : null}
      {tool !== 'sign' && page.ocrWords === undefined ? (
        <div className="hint">{ocrStatus}</div>
      ) : tool === 'redact' && page.ocrWords?.length === 0 ? (
        <div className="hint">{t('canvas.noOcrText')}</div>
      ) : null}
      {tool === 'sign' && pendingSignature ? (
        <div className="hint">{t('canvas.stampHint')}</div>
      ) : null}
    </>
  )
}
