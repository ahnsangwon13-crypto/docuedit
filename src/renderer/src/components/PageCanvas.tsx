import { useEffect, useMemo, useRef, useState } from 'react'
import { clearSignatureClipboardMemory, clipboardHasImage, copyImageUrlToClipboard, copySignatureClip, imageFilesFromPaste, insertClipboardImage, insertPastedImages, pasteSignatureClip, setOcrPasteGuard } from '../lib/clipboardImage'
import { loadImage } from '../lib/images'
import { joinWords, mergeLineRects, sameLine, selectionFromDrag, sortReadingOrder, wordAtPoint, wordsForSelection } from '../lib/ocrSelect'
import { useStore } from '../store'
import { OverlayTextToolbar } from './TextFormatBar'
import type { Overlay, PageItem, TextOverlay } from '../types'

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
    fontFamily: 'Malgun Gothic',
    bold: false,
    color: '#111827',
    fillBg: opts.fillBg ?? false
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

function focusTextField(id: string): void {
  window.setTimeout(() => {
    document.querySelector<HTMLElement>(`.overlay-text[data-overlay-id="${id}"]`)?.focus()
  }, 0)
}

function textOverlayStyle(overlay: TextOverlay, scale: number) {
  return {
    fontSize: `${Math.max(8, overlay.fontSize * scale)}px`,
    color: overlay.color,
    fontFamily: `"${overlay.fontFamily || 'Malgun Gothic'}", "Malgun Gothic", sans-serif`,
    fontWeight: overlay.bold ? 700 : 400
  }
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
  onChange
}: {
  overlay: TextOverlay
  editing: boolean
  style: { fontSize: string; color: string; fontFamily: string; fontWeight: number }
  onChange: (text: string) => void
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
      onPointerDown={(event) => {
        if (editing) event.stopPropagation()
      }}
    />
  )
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
  const editingIdRef = useRef<string | null>(null)
  panPosRef.current = panPos
  pageRef.current = page
  toolRef.current = tool
  editingIdRef.current = editingId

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
  }, [page?.id, page?.width, page?.height])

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
      if (toolRef.current === 'sign') return false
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
      if (overlay?.type !== 'signature') return false
      const copied = copySignatureClip({
        dataUrl: overlay.dataUrl,
        width: overlay.width,
        height: overlay.height,
        x: overlay.x,
        y: overlay.y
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
          overlay.type === 'signature'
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
                32,
                Math.max(20, overlay.fontSize * 1.15),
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
    if (event.detail >= 3) {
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
    setSel({ from: idx, to: idx })
    useStore.getState().selectOverlay(null)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onSelectDoubleClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (!page || spaceHeld.current || tool === 'sign') return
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
    const hit = selectDrag.current != null || wordAtPoint(words, x, y) >= 0
    event.currentTarget.classList.toggle('hit-text', hit)
  }

  function onOcrPointerLeave(event: React.PointerEvent<HTMLDivElement>): void {
    if (selectDrag.current) return
    event.currentTarget.classList.remove('hit-text')
  }

  function onSelectContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    event.preventDefault()
    if (!page || spaceHeld.current || tool === 'sign') return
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
    setSel(null)
    setMenu(null)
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

  function onTextChange(overlay: TextOverlay, text: string): void {
    if (!page) return
    const current = useStore.getState().pages.find((item) => item.id === page.id)
    const latest = current?.overlays.find((item) => item.id === overlay.id)
    if (!latest || latest.type !== 'text') return
    useStore.getState().updateOverlay(page.id, { ...latest, text })
  }

  return (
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
        className={`stage-inner${tool !== 'sign' && !hand ? ' can-select-text' : ''}${tool === 'text' && !hand ? ' draw-text' : ''}`}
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
            const editing = editingId === overlay.id
            const typeStyle = textOverlayStyle(overlay, scale)
            return (
              <div
                key={overlay.id}
                className={`overlay text ${overlay.fillBg ? 'fill' : ''} ${selected ? 'selected' : ''} ${empty ? 'empty' : ''} ${editing ? 'editing' : ''}`}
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
                  setEditingId(overlay.id)
                  focusTextField(overlay.id)
                }}
              >
                <OverlayTextEditor
                  overlay={overlay}
                  editing={editing}
                  style={typeStyle}
                  onChange={(text) => onTextChange(overlay, text)}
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
                  title="서명 삭제"
                  aria-label="서명 삭제"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    useStore.getState().removeOverlay(page.id, overlay.id)
                  }}
                >
                  삭제
                </button>
              ) : null}
              <img src={overlay.dataUrl} alt="서명" draggable={false} />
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
      {tool !== 'sign' && page.ocrWords === undefined ? (
        <div className="hint">{status.startsWith('글자 인식') ? status : '글자 인식 중'}</div>
      ) : null}
      {tool === 'sign' && pendingSignature ? (
        <div className="hint">서명을 붙일 위치를 클릭하세요. 붙인 뒤 모서리를 끌어 크기를 조절하고, Ctrl+C / Ctrl+V로 복제합니다.</div>
      ) : null}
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
  )
}
