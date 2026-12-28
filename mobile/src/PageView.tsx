import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { Overlay, PageItem } from '../../src/renderer/src/types'
import { RUB_WIDTH } from './snap'
import { useApp } from './store'

const MAX_ZOOM = 6
const TAP_SLOP = 8

interface View {
  zoom: number
  x: number
  y: number
}
interface Point {
  x: number
  y: number
}
interface Box extends Point {
  width: number
  height: number
}

const HOME: View = { zoom: 1, x: 0, y: 0 }

function touches(overlay: Overlay, at: Point, slack: number): boolean {
  return (
    at.x >= overlay.x - slack &&
    at.x <= overlay.x + overlay.width + slack &&
    at.y >= overlay.y - slack &&
    at.y <= overlay.y + overlay.height + slack
  )
}

/** One finger rubs a mask on (masking) or moves/swipes; two fingers always zoom. */
export function PageView({ page, masking }: { page: PageItem; masking: boolean }) {
  const { index, goTo, rub, prepare, settling, removeMask } = useApp()
  const area = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>(HOME)
  const [draft, setDraft] = useState<[number, number][]>([])
  const drawn = useRef<[number, number][]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const points = useRef(new Map<number, Point>())
  const gesture = useRef<{ start: Point; from: View; pinch?: { distance: number; mid: Point }; moved: boolean; multi: boolean } | null>(null)

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const measure = (): void => setSize({ width: el.clientWidth, height: el.clientHeight })
    // Measured at once: coming back from the camera, the observer's first call can be late and the page stays blank.
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    document.addEventListener('visibilitychange', measure)
    // Otherwise the browser treats a quick rub as a fling and swallows the next tap, such as Undo.
    const still = (event: TouchEvent): void => event.preventDefault()
    el.addEventListener('touchmove', still, { passive: false })
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', measure)
      el.removeEventListener('touchmove', still)
    }
  }, [])
  useEffect(() => {
    setView(HOME)
    setSelected(null)
    clearDraft()
  }, [page.id, page.imageUrl])
  useEffect(() => {
    if (masking) prepare()
  }, [masking, page.imageUrl, prepare])

  function clearDraft(): void {
    drawn.current = []
    setDraft([])
  }

  const fit = Math.min((size.width - 24) / page.width, (size.height - 24) / page.height)
  const width = Math.max(0, page.width * fit)
  const height = Math.max(0, page.height * fit)

  const clampView = (next: View): View => {
    const zoom = Math.max(1, Math.min(MAX_ZOOM, next.zoom))
    const roomX = Math.max(0, (width * zoom - size.width) / 2 + 24)
    const roomY = Math.max(0, (height * zoom - size.height) / 2 + 24)
    return zoom === 1
      ? HOME
      : { zoom, x: Math.max(-roomX, Math.min(roomX, next.x)), y: Math.max(-roomY, Math.min(roomY, next.y)) }
  }

  const toPage = (point: Point): Point => {
    const rect = sheet.current!.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(page.width, ((point.x - rect.left) / rect.width) * page.width)),
      y: Math.max(0, Math.min(page.height, ((point.y - rect.top) / rect.height) * page.height))
    }
  }

  const pinchOf = (): { distance: number; mid: Point } => {
    const [a, b] = [...points.current.values()]
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  }

  const down = (event: PointerEvent): void => {
    if ((event.target as Element).closest('button')) return
    area.current?.setPointerCapture(event.pointerId)
    const point = { x: event.clientX, y: event.clientY }
    points.current.set(event.pointerId, point)
    if (points.current.size === 1) gesture.current = { start: point, from: view, moved: false, multi: false }
    else if (points.current.size === 2 && gesture.current) {
      clearDraft()
      gesture.current = { ...gesture.current, from: view, pinch: pinchOf(), multi: true }
    }
  }

  const move = (event: PointerEvent): void => {
    if (!points.current.has(event.pointerId) || !gesture.current) return
    const point = { x: event.clientX, y: event.clientY }
    points.current.set(event.pointerId, point)
    const g = gesture.current
    if (g.pinch && points.current.size >= 2) {
      const now = pinchOf()
      const rect = area.current!.getBoundingClientRect()
      const zoom = Math.max(1, Math.min(MAX_ZOOM, (g.from.zoom * now.distance) / g.pinch.distance))
      const ratio = zoom / g.from.zoom
      const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      // Keeps the spot between the fingers under them.
      setView(
        clampView({
          zoom,
          x: now.mid.x - center.x - (g.pinch.mid.x - center.x - g.from.x) * ratio,
          y: now.mid.y - center.y - (g.pinch.mid.y - center.y - g.from.y) * ratio
        })
      )
      return
    }
    if (g.multi) return
    const dx = point.x - g.start.x
    const dy = point.y - g.start.y
    if (!g.moved && Math.hypot(dx, dy) < TAP_SLOP) return
    g.moved = true
    if (masking) {
      if (!drawn.current.length) {
        setSelected(null)
        const first = toPage(g.start)
        drawn.current.push([first.x, first.y])
      }
      // Fast rubbing moves far between frames; the in-between positions keep the line on the finger's path.
      const between = event.nativeEvent.getCoalescedEvents?.() ?? []
      for (const step of between.length ? between : [event.nativeEvent]) {
        const at = toPage({ x: step.clientX, y: step.clientY })
        const last = drawn.current[drawn.current.length - 1]
        if (Math.hypot(at.x - last[0], at.y - last[1]) >= 1.5) drawn.current.push([at.x, at.y])
      }
      setDraft([...drawn.current])
    } else if (view.zoom > 1) setView(clampView({ zoom: g.from.zoom, x: g.from.x + dx, y: g.from.y + dy }))
  }

  const up = (event: PointerEvent): void => {
    if (!points.current.delete(event.pointerId)) return
    const g = gesture.current
    if (points.current.size > 0 || !g) return
    gesture.current = null
    if (g.multi || event.type === 'pointercancel') {
      clearDraft()
      return
    }
    const dx = event.clientX - g.start.x
    if (!g.moved) {
      const at = toPage(g.start)
      const hit = [...page.overlays].reverse().find((o) => touches(o, at, 8 / (fit * view.zoom)))
      setSelected(hit ? hit.id : null)
    } else if (masking) {
      void rub(drawn.current)
      clearDraft()
    } else if (g.from.zoom === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(event.clientY - g.start.y) * 1.4) {
      goTo(index + (dx < 0 ? 1 : -1))
    }
  }

  const place = (box: Box): React.CSSProperties => ({
    left: `${(box.x / page.width) * 100}%`,
    top: `${(box.y / page.height) * 100}%`,
    width: `${(box.width / page.width) * 100}%`,
    height: `${(box.height / page.height) * 100}%`
  })

  const strokes = [...settling.filter((item) => item.pageId === page.id).map((item) => item.points), ...(draft.length > 1 ? [draft] : [])]

  return (
    <div className="page-area" ref={area} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div
        className="page-sheet"
        ref={sheet}
        style={{ width, height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        <img src={page.imageUrl} alt={`${index + 1}쪽`} draggable={false} />
        {page.overlays.map((overlay) => (
          <div key={overlay.id} className={`mask${overlay.type === 'erase' && overlay.color === '#ffffff' ? ' white' : ''}${overlay.id === selected ? ' selected' : ''}`} style={place(overlay)}>
            {overlay.id === selected ? (
              <button
                type="button"
                className="mask-remove"
                style={{ transform: `translate(-50%, -130%) scale(${1 / view.zoom})` }}
                onClick={() => {
                  setSelected(null)
                  removeMask(overlay.id)
                }}
              >
                가림 해제
              </button>
            ) : null}
          </div>
        ))}
        {strokes.length ? (
          <svg className="rubbing" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" aria-hidden="true">
            {strokes.map((points, i) => (
              <polyline key={i} points={points.map((p) => p.join(',')).join(' ')} strokeWidth={RUB_WIDTH} />
            ))}
          </svg>
        ) : null}
      </div>
    </div>
  )
}
