import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { clearSignatureClipboardMemory, clipboardHasImage, copyImageUrlToClipboard, copySignatureClip, imageFilesFromPaste, insertClipboardImage, insertPastedImages, pasteSignatureClip, setOcrPasteGuard } from '../lib/clipboardImage'
import { prepareRedact, redactPlan } from '../lib/redact'
import { loadImage } from '../lib/images'
import { joinWords, mergeLineRects, sameLine, selectionFromDrag, sortReadingOrder, wordAtPoint, wordsForSelection } from '../lib/ocrSelect'
import { fontStack, lastFontFamily, measureTextWidth, overlayBaseline, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from '../lib/textMetrics'
import { matchFont } from '../lib/fontMatch'
import { useStore, type RedactToken } from '../store'
import { OverlayTextToolbar } from './TextFormatBar'
import type { OcrWord, Overlay, PageItem, TextOverlay, Tool } from '../types'
import { isStampOverlay, MAX_TEXT_FONT, MIN_TEXT_FONT } from '../types'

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

function PageBitmap({ src, width, height }: { src: string; width: number; height: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<{ src: string; image: HTMLImageElement } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const bw = Math.max(1, Math.round(width * dpr))
    const bh = Math.max(1, Math.round(height * dpr))
    canvas.width = bw
    canvas.height = bh
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`

    function draw(image: HTMLImageElement): void {
      if (cancelled) return
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) return
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(image, 0, 0, bw, bh)
    }

    const cached = imageRef.current
    if (cached && cached.src === src && cached.image.complete) {
      draw(cached.image)
      return () => {
        cancelled = true
      }
    }

    void loadImage(src).then((image) => {
      imageRef.current = { src, image }
      draw(image)
    })
    return () => {
      cancelled = true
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
    whiteSpace: overlay.fitWidth ? ('nowrap' as const) : undefined,
    padding: `${TEXT_PAD_Y * scale}px ${TEXT_PAD_X * scale}px`,
    lineHeight: TEXT_LINE_HEIGHT
  }
}

function medianHeight(list: OcrWord[]): number {
  const heights = list.map((word) => word.height).sort((a, b) => a - b)
  return heights[Math.floor(heights.length / 2)] || 16
}

function fontForWordHeight(height: number): number {
  return Math.max(MIN_TEXT_FONT, Math.min(MAX_TEXT_FONT, Math.round(height * 0.86)))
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
  onFocus
}: {
  overlay: TextOverlay
  editing: boolean
  style: ReturnType<typeof textOverlayStyle>
  onChange: (text: string) => void
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onFocus?: () => void
}) {
  return (
    <textarea
      data-overlay-id={overlay.id}
      className="overlay-text"
      value={overlay.text}
      readOnly={!editing}
      spellCheck={false}
      placeholder="텍스트 입력"
      style={style}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onPointerDown={(event) => {
        if (editing) event.stopPropagation()
      }}
    />
  )
}

const MODE_PILL: Partial<Record<Tool, { label: string; desc: string }>> = {
  text: { label: '텍스트', desc: '드래그해서 글상자 만들기' },
  sign: { label: '서명', desc: '클릭해서 붙이기' },
  redact: { label: '수정하기', desc: '글자를 클릭하거나 드래그 · 다 지우면 삭제 · Esc 취소' }
}

/** One 수정하기 edit: the boxes being typed in and the undo point that reverts all of it. */
interface RedactSession {
  pageId: string
  ids: string[]
  /** Text each box had when the edit opened; an edit that changes nothing leaves the page untouched. */
  before: Record<string, string>
  /** Null while re-editing an old box until the first change, so a look-only click adds no undo step. */
  token: RedactToken | null
}

/** Splits selected words into runs that sit together on one line, so text stays in its own table cell. */
function wordRuns(list: OcrWord[]): OcrWord[][] {
  const runs: OcrWord[][] = []
  for (const word of list) {
    const run = runs[runs.length - 1]
    const last = run?.[run.length - 1]
    const gapLimit = last ? Math.max(4, Math.min(last.height, word.height) * 0.55) : 0
    const right = run ? Math.max(...run.map((item) => item.x + item.width)) : 0
    if (last && sameLine(last, word) && word.x <= right + gapLimit) run.push(word)
    else runs.push([word])
  }
  return runs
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
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function writeClipboard(text: string): boolean {
  if (!text) return false
  clearSignatureClipboardMemory()
  let ok = false
  try {
    if (window.api?.writeClipboard?.(text)) ok = true
  } catch {
    /* fallback */
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.left = '-9999px'
    el.style.top = '0'
    document.body.appendChild(el)
    el.focus()
    el.select()
    if (document.execCommand('copy')) ok = true
    el.remove()
  } catch {
    /* fallback */
  }
  void navigator.clipboard?.writeText(text)
  return ok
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
  const [panPos, setPanPos] = useState({ x: 0, y: 0 })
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
  const pan = useRef<{ x: number; y: number; ox: number; oy: number; nx: number; ny: number } | null>(null)
  const didPan = useRef(false)
  const innerRef = useRef<HTMLDivElement>(null)
  const panPosRef = useRef(panPos)
  const scrollFreeze = useRef({ left: 0, top: 0 })
  const lastPagePt = useRef({ x: 40, y: 40 })
  const selectDrag = useRef<{ startIndex: number; originX: number; originY: number; moved: boolean } | null>(null)
  const selTextRef = useRef('')
  const pageRef = useRef(page)
  const toolRef = useRef(tool)
  const [sel, setSel] = useState<{ from: number; to: number; x0?: number; y0?: number; x1?: number; y1?: number } | null>(null)
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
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
  panPosRef.current = panPos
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

  useEffect(() => {
    function fit(): void {
      if (!page || !stageRef.current) return
      const pad = 64
      const maxW = Math.max(240, stageRef.current.clientWidth - pad)
      const maxH = Math.max(240, stageRef.current.clientHeight - pad)
      setFitScale(Math.min(maxW / page.width, maxH / page.height))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [page?.id, page?.width, page?.height])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    function onWheel(event: WheelEvent): void {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      if (event.deltaY < 0) useStore.getState().zoomIn()
      else useStore.getState().zoomOut()
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    function freezeScroll(): void {
      const stage = stageRef.current
      if (!stage) return
      scrollFreeze.current = { left: stage.scrollLeft, top: stage.scrollTop }
    }

    function restoreScroll(): void {
      const stage = stageRef.current
      if (!stage) return
      stage.scrollLeft = scrollFreeze.current.left
      stage.scrollTop = scrollFreeze.current.top
    }

    function setHandMode(on: boolean): void {
      if (on) freezeScroll()
      spaceHeld.current = on
      setHand(on)
      if (!on) {
        const gesture = pan.current
        pan.current = null
        stageRef.current?.classList.remove('panning')
        if (gesture) setPanPos({ x: gesture.nx, y: gesture.ny })
        restoreScroll()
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

    function onScroll(): void {
      if (spaceHeld.current) restoreScroll()
    }

    function onBlur(): void {
      setHandMode(false)
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    const stage = stageRef.current
    stage?.addEventListener('scroll', onScroll)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      stage?.removeEventListener('scroll', onScroll)
    }
  }, [page?.id])

  useEffect(() => {
    currentHitRef.current?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
  }, [searchIndex, page?.id])

  useEffect(() => {
    setPanPos({ x: 0, y: 0 })
    setEditingId(null)
  }, [page?.id])

  useEffect(() => {
    setSel(null)
    setMarquee(null)
    setMenu(null)
    setHoverIdx(-1)
  }, [page?.id, page?.width, page?.height])

  useEffect(() => {
    if (sessionRef.current && (tool !== 'redact' || sessionRef.current.pageId !== page?.id)) {
      redactOps.current.finish('commit')
    }
    if (tool !== 'redact') setHoverIdx(-1)
    else if (page) prepareRedact(page)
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
      event.preventDefault()
      event.stopPropagation()
      return true
    }

    function copySelectedImage(event: ClipboardEvent | KeyboardEvent): boolean {
      const url = imageCopyUrl()
      if (!url) return false
      event.preventDefault()
      event.stopPropagation()
      void copyImageUrlToClipboard(url)
      return true
    }

    function onCopy(event: ClipboardEvent): void {
      if (isTypingTarget(event.target)) return
      if (copySelection(event)) return
      if (copySelectedSignature(event)) return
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
  displayWidthRef.current = displayWidth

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
      if (width < 16 && height < 16) return
      const x = Math.max(0, Math.min(draw.originX, draw.x))
      const y = Math.max(0, Math.min(draw.originY, draw.y))
      const overlay = makeTextOverlay({
        x,
        y,
        width: Math.max(32, Math.min(width, current.width - x)),
        height: Math.max(28, Math.min(height, current.height - y)),
        text: '',
        fontSize: 22
      })
      useStore.getState().addOverlay(current.id, overlay)
      setEditingId(null)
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
    if (!spaceHeld.current || !stageRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pan.current = {
      x: event.clientX,
      y: event.clientY,
      ox: panPosRef.current.x,
      oy: panPosRef.current.y,
      nx: panPosRef.current.x,
      ny: panPosRef.current.y
    }
    didPan.current = false
    stageRef.current.classList.add('panning')
  }

  function onStagePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (!pan.current || !innerRef.current) return
    const nx = pan.current.ox + (event.clientX - pan.current.x)
    const ny = pan.current.oy + (event.clientY - pan.current.y)
    pan.current.nx = nx
    pan.current.ny = ny
    if (Math.abs(nx - pan.current.ox) > 2 || Math.abs(ny - pan.current.oy) > 2) didPan.current = true
    innerRef.current.style.transform = `translate(${snapCss(nx)}px, ${snapCss(ny)}px)`
  }

  function onStagePointerUp(): void {
    const gesture = pan.current
    pan.current = null
    stageRef.current?.classList.remove('panning')
    if (!gesture) return
    setPanPos({ x: gesture.nx, y: gesture.ny })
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
    if (editingId) setEditingId(null)
    if (spaceHeld.current || hand || tool === 'sign' || event.button !== 0) return
    const el = innerRef.current
    if (!el) return
    event.preventDefault()
    event.stopPropagation()
    const { x, y } = pageToLocal(page, displayWidth, event.clientX, event.clientY, el.getBoundingClientRect())
    lastPagePt.current = { x, y }
    setMarquee(null)
    if (tool === 'text') {
      selectDrag.current = null
      textDraw.current = { originX: x, originY: y, x, y, moved: false }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    const idx = wordAtPoint(words, x, y)
    if (idx < 0) {
      selectDrag.current = null
      setSel(null)
      setMarquee(null)
      useStore.getState().selectOverlay(null)
      return
    }
    if (event.detail >= 3 && tool !== 'redact') {
      let from = idx
      let to = idx
      while (from > 0 && sameLine(words[from - 1], words[from])) from -= 1
      while (to < words.length - 1 && sameLine(words[to], words[to + 1])) to += 1
      selectDrag.current = null
      setSel({ from, to })
      useStore.getState().selectOverlay(null)
      skipStageClick.current = true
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
    if (tool === 'text' || hand || spaceHeld.current) return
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
    const line = (target.ocrWords ?? []).filter((word) => run.some((item) => sameLine(item, word)))
    const fontSize = fontForWordHeight(medianHeight(line.length >= run.length ? line : run))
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
          const measured = match.sizes[index]
          const fontSize = measured
            ? Math.max(MIN_TEXT_FONT, Math.min(MAX_TEXT_FONT, Math.round(measured)))
            : box.fontSize
          if (box.fontFamily === match.family && box.bold === match.bold && fontSize === box.fontSize) return
          const baselineY = box.y + overlayBaseline(box)
          const glyphRight = Math.max(...run.map((word) => word.x + word.width))
          const next: TextOverlay = { ...box, fontFamily: match.family, bold: match.bold, fontSize }
          next.y = Math.max(0, baselineY - overlayBaseline(next))
          next.height = Math.max(baselineY - next.y + next.fontSize * 0.3, next.fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2)
          if (next.fitWidth) next.width = hugWidth(next.text, next, next.x, glyphRight, owner.width)
          store.updateOverlayQuiet(current.pageId, next)
        })
      })
    }, 0)
  }

  function reopenText(overlay: TextOverlay): void {
    if (!page) return
    if (sessionRef.current) finishRedact('commit')
    const next: RedactSession = { pageId: page.id, ids: [overlay.id], before: { [overlay.id]: overlay.text }, token: null }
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

  const modePill = MODE_PILL[tool]
  const ocrStatus = status.startsWith('글자 인식') ? status : '글자 인식 중'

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
        className={`stage-inner${tool !== 'sign' && !hand ? ' can-select-text' : ''}${tool === 'text' && !hand ? ' draw-text' : ''}${tool === 'sign' && pendingSignature && !hand ? ' place-sign' : ''}`}
        ref={innerRef}
        style={{
          width: displayWidth,
          height: displayHeight,
          transform: `translate(${snapCss(panPos.x)}px, ${snapCss(panPos.y)}px)`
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
            className="ocr-marquee"
            style={{
              left: marquee.x * scale,
              top: marquee.y * scale,
              width: marquee.width * scale,
              height: marquee.height * scale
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
                  onKeyDown={inSession ? onSessionKeyDown : undefined}
                  onFocus={inSession ? () => useStore.getState().selectOverlay(overlay.id) : undefined}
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
        {page.overlays.map((overlay) => {
          if (overlay.type !== 'text' || overlay.id !== selectedOverlayId) return null
          const boxTop = overlay.y * scale
          const boxLeft = overlay.x * scale
          const boxHeight = overlay.height * scale
          const below = boxTop < 40
          return (
            <OverlayTextToolbar
              key={`tb-${overlay.id}`}
              overlay={overlay}
              below={below}
              style={{
                left: boxLeft,
                top: below ? boxTop + boxHeight + 6 : boxTop - 6
              }}
            />
          )
        })}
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
      {modePill && (tool !== 'sign' || pendingSignature) ? (
        <div className="mode-bar" role="status">
          <strong>{modePill.label}</strong>
          <span className="mode-bar-desc">{tool === 'redact' && page.ocrWords === undefined ? ocrStatus : modePill.desc}</span>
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
