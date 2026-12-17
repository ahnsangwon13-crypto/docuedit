import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { clearSignatureClipboardMemory, clipboardHasImage, copyImageUrlToClipboard, copySignatureClip, imageFilesFromPaste, insertClipboardImage, insertPastedImages, pasteSignatureClip, setOcrPasteGuard } from '../lib/clipboardImage'
import { prepareRedact, redactPlan } from '../lib/redact'
import { loadImage } from '../lib/images'
import { recognizeRegion } from '../lib/ocr'
import { pdfPageSource, renderPdfPageAt } from '../lib/pdfSource'
import { joinWords, mergeLineRects, sameLine, selectionFromDrag, sortReadingOrder, wordAtPoint, wordsForSelection } from '../lib/ocrSelect'
import { fontStack, lastFontFamily, measureTextWidth, overlayBaseline, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from '../lib/textMetrics'
import { matchFont } from '../lib/fontMatch'
import { estimatedFontSize, fontForWordHeight, matchedFontSize, wordRuns } from '../lib/textMatch'
import { useStore, type RedactToken } from '../store'
import { OverlayTextToolbar } from './TextFormatBar'
import type { OcrWord, Overlay, PageItem, TextOverlay, Tool } from '../types'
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

const MODE_PILL: Partial<Record<Tool, { label: string; desc: string }>> = {
  text: { label: '텍스트', desc: '드래그해서 글상자 만들기' },
  sign: { label: '서명', desc: '클릭해서 붙이기' },
  redact: { label: '수정하기', desc: '글자를 클릭하거나 드래그 · 다 지우면 삭제 · Esc 취소' },
  mask: { label: '가리기', desc: '드래그로 가리기' },
  crop: { label: '자르기', desc: '남길 영역을 드래그한 뒤 적용(Enter)을 누르세요' },
  regionOcr: { label: '영역 인식', desc: '읽을 영역을 드래그하면 다시 읽어 복사하거나 바로 수정할 수 있습니다' }
}

function isBoxDrawTool(tool: Tool): boolean {
  return tool === 'text' || tool === 'mask' || tool === 'crop' || tool === 'regionOcr'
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
  useStore.getState().setToast(`'${flat.length > 24 ? `${flat.slice(0, 24)}…` : flat}' 복사했습니다.`)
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
  const page = useStore((s) => {
    const doc = s.documents.find((item) => item.id === s.activeDocId)
    const pages = doc?.pages ?? s.pages
    return pages.find((item) => item.id === s.selectedId) ?? pages[0]
  })
  const tool = useStore((s) => s.tool)
  const maskColor = useStore((s) => s.maskColor)
  const selectedOverlayId = useStore((s) => s.selectedOverlayId)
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
    dx: number
    dy: number
    sx: number
    sy: number
    moved: boolean
    fromHandle: boolean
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

  const words = useMemo(() => sortReadingOrder(page?.ocrWords ?? []), [page?.ocrWords])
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
      const prev = prevViewRef.current
      if (!prev || !stage) return
      prev.scrollLeft = stage.scrollLeft
      prev.scrollTop = stage.scrollTop
      prev.clientWidth = stage.clientWidth
      prev.clientHeight = stage.clientHeight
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

      if (event.shiftKey || event.altKey) return
      if (spaceHeld.current || pan.current) return
      if (isTypingTarget(event.target) || editingIdRef.current || sessionRef.current || menuOpenRef.current) return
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
    if (!menu) return
    function close(event: PointerEvent): void {
      if (event.target instanceof Element && event.target.closest('.ctx-menu')) return
      setMenu(null)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])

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
      useStore.getState().setToast('글상자를 복사했습니다.')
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
        const overlayId = useStore.getState().selectedOverlayId
        const overlay = current && overlayId ? current.overlays.find((item) => item.id === overlayId) : undefined
        if (current && overlay) {
          event.preventDefault()
          event.stopPropagation()
          const step = event.shiftKey ? 10 : 1
          const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
          const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
          const next = clampOverlayPos(overlay, overlay.x + dx, overlay.y + dy, current.width, current.height)
          if (next.x !== overlay.x || next.y !== overlay.y) {
            useStore.getState().updateOverlay(current.id, { ...overlay, x: next.x, y: next.y }, `nudge:${overlay.id}`)
          }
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
        const overlayId = useStore.getState().selectedOverlayId
        if (current && overlayId && !editingIdRef.current) {
          event.preventDefault()
          event.stopPropagation()
          useStore.getState().removeOverlay(current.id, overlayId)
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
        if (selTextRef.current || menuOpenRef.current) event.preventDefault()
        setSel(null)
        setMenu(null)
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
      stage.scrollLeft = 0
      stage.scrollTop = 0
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
        useStore.getState().setToast('선택 영역을 다시 읽는 중…')
        void recognizeRegion(current.imageUrl, { width: current.width, height: current.height }, box).then((text) => {
          if (regionOcrNonce.current !== req || pageRef.current?.id !== targetPageId || toolRef.current !== 'regionOcr') {
            return
          }
          const clean = text.trim()
          if (clean) {
            copyPickedText(clean)
            setRegionResult({ pageId: targetPageId, box, text: clean })
          } else {
            useStore.getState().setToast('선택 영역에서 글자를 찾지 못했습니다.')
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
          isStampOverlay(overlay)
            ? resizeAspectBox(
                resize.current.orig,
                resize.current.handle,
                at.x - resize.current.startX,
                at.y - resize.current.startY,
                24,
                current.width,
                current.height
              )
            : resizeBox(
                resize.current.orig,
                resize.current.handle,
                at.x - resize.current.startX,
                at.y - resize.current.startY,
                overlay.type === 'erase' ? 8 : 32,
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
      const overlay = current.overlays.find((item) => item.id === gesture.overlayId)
      if (!overlay) return
      const next = clampOverlayPos(overlay, at.x - gesture.dx, at.y - gesture.dy, current.width, current.height)
      if (Math.hypot(event.clientX - gesture.sx, event.clientY - gesture.sy) > 4) gesture.moved = true
      if (!gesture.moved) return
      skipStageClick.current = true
      useStore.getState().updateOverlay(current.id, { ...overlay, x: next.x, y: next.y })
    }

    function onUp(): void {
      drag.current = null
      resize.current = null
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
    if (spaceHeld.current || hand || tool === 'sign' || event.button !== 0) return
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
    if (spaceHeld.current) return
    event.stopPropagation()
    if (!page) return
    if (!fromHandle && editingId === overlay.id) return
    if (!fromHandle && session?.ids.includes(overlay.id)) return
    setSel(null)
    setMenu(null)
    if (tool === 'redact' && overlay.type === 'text' && !fromHandle) {
      event.preventDefault()
      reopenText(overlay)
      return
    }
    useStore.getState().selectOverlay(overlay.id)
    const at = pagePoint(event)
    if (!at) return
    drag.current = {
      overlayId: overlay.id,
      dx: at.x - overlay.x,
      dy: at.y - overlay.y,
      sx: event.clientX,
      sy: event.clientY,
      moved: false,
      fromHandle
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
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
    useStore.getState().setToast(status.startsWith('글자 인식') ? status : '글자 인식 중')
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

  const modePill = MODE_PILL[tool]
  const ocrStatus = status.startsWith('글자 인식') ? status : '글자 인식 중'
  const selectedTextOverlay = selectedOverlayId
    ? page.overlays.find((item): item is TextOverlay => item.type === 'text' && item.id === selectedOverlayId)
    : undefined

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
      <div className="stage-sizer">
      <div
        className={`stage-inner${tool !== 'sign' && !hand ? ' can-select-text' : ''}${isBoxDrawTool(tool) && !hand ? ' draw-text' : ''}${tool === 'sign' && pendingSignature && !hand ? ' place-sign' : ''}`}
        ref={innerRef}
        style={{
          width: displayWidth,
          height: displayHeight
        }}
        onClick={(event) => void onStageClick(event)}
      >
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
              height: marquee.height * scale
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
        {tool !== 'sign' && !hand ? (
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
          const selected = selectedOverlayId === overlay.id
          const empty = overlay.type === 'text' && isEmptyText(overlay)
          if (overlay.type === 'text') {
            const inSession = session?.ids.includes(overlay.id) ?? false
            const editing = editingId === overlay.id || inSession
            const typeStyle = textOverlayStyle(overlay, scale)
            return (
              <div
                key={overlay.id}
                data-overlay-id={overlay.id}
                className={`overlay text ${overlay.fillBg ? 'fill' : ''} ${selected ? 'selected' : ''} ${empty ? 'empty' : ''} ${editing ? 'editing' : ''} ${tool === 'redact' && !inSession ? 'redact-target' : ''}`}
                style={{
                  left: overlay.x * scale,
                  top: overlay.y * scale,
                  width: overlay.width * scale,
                  height: overlay.height * scale,
                  pointerEvents: 'auto'
                }}
                onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
                onClick={(event) => event.stopPropagation()}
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
                {selected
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
                className={`overlay erase ${selected ? 'selected' : ''}`}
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
              >
                {selected ? (
                  <button
                    type="button"
                    className="overlay-delete"
                    title="지우기 삭제"
                    aria-label="지우기 삭제"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      useStore.getState().removeOverlay(page.id, overlay.id)
                    }}
                  >
                    삭제
                  </button>
                ) : null}
                {selected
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
          return (
            <div
              key={overlay.id}
              className={`overlay signature ${selected ? 'selected' : ''}`}
              style={{
                left: overlay.x * scale,
                top: overlay.y * scale,
                width: overlay.width * scale,
                height: overlay.height * scale,
                pointerEvents: 'auto'
              }}
              onPointerDown={(event) => onOverlayPointerDown(event, overlay)}
              onClick={(event) => event.stopPropagation()}
            >
              {selected ? (
                <button
                  type="button"
                  className="overlay-delete"
                  title={overlay.type === 'image' ? '이미지 삭제' : '서명 삭제'}
                  aria-label={overlay.type === 'image' ? '이미지 삭제' : '서명 삭제'}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    useStore.getState().removeOverlay(page.id, overlay.id)
                  }}
                >
                  삭제
                </button>
              ) : null}
              <img src={overlay.dataUrl} alt={overlay.type === 'image' ? '삽입 이미지' : '서명'} draggable={false} />
              {selected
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
                    title="이 영역의 글자를 지우고 바로 수정합니다"
                    onClick={() => void editRegionOcr(regionResult)}
                  >
                    바로 수정
                  </button>
                  <button
                    type="button"
                    title="인식된 글자 다시 복사"
                    onClick={() => copyPickedText(regionResult.text)}
                  >
                    복사
                  </button>
                  <button
                    type="button"
                    className="region-ocr-close"
                    title="닫기 (Esc)"
                    aria-label="닫기"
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
      </div>
      {menu ? (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button
            type="button"
            onClick={() => {
              const text = selTextRef.current
              if (text) writeClipboard(text)
              setMenu(null)
            }}
          >
            복사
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
                검정
              </button>
              <button
                type="button"
                className={maskColor === '#ffffff' ? 'active' : ''}
                onClick={() => useStore.getState().setMaskColor('#ffffff')}
              >
                흰색
              </button>
              <span className="mode-bar-group" role="group" aria-label="주민번호 자동 가리기">
                <span className="mode-bar-label">주민번호</span>
                <button
                  type="button"
                  className="mode-bar-accent"
                  title="현재 페이지의 주민등록번호 뒷자리를 자동으로 가립니다"
                  aria-label="현재 페이지의 주민등록번호 뒷자리를 자동으로 가립니다"
                  onClick={() => void useStore.getState().maskRrnNumbers({ allPages: false })}
                >
                  현재페이지
                </button>
                <button
                  type="button"
                  title="전체 페이지의 주민등록번호 뒷자리를 자동으로 가립니다"
                  aria-label="전체 페이지의 주민등록번호 뒷자리를 자동으로 가립니다"
                  onClick={() => void useStore.getState().maskRrnNumbers({ allPages: true })}
                >
                  전체페이지
                </button>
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
              자르기 적용 <kbd>Enter</kbd>
            </button>
          ) : null}
          <button type="button" title="선택으로 돌아가기 (Esc)" onClick={() => useStore.getState().setTool('select')}>
            나가기 <kbd>Esc</kbd>
          </button>
        </div>
      ) : null}
      {tool !== 'sign' && page.ocrWords === undefined ? (
        <div className="hint">{ocrStatus}</div>
      ) : tool === 'redact' && page.ocrWords?.length === 0 ? (
        <div className="hint">인식된 글자가 없습니다.</div>
      ) : null}
      {tool === 'sign' && pendingSignature ? (
        <div className="hint">붙인 뒤 모서리를 끌어 크기 조절 · Ctrl+C / Ctrl+V로 복제</div>
      ) : null}
    </>
  )
}
