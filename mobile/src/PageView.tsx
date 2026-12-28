import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { PageItem } from '../../src/renderer/src/types'
import { useApp } from './store'

const MAX_ZOOM = 6
const TAP_SLOP = 8
const MIN_MASK = 8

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

/** One finger draws a mask (masking) or moves/swipes; two fingers always zoom. */
export function PageView({ page, masking }: { page: PageItem; masking: boolean }) {
  const { index, goTo, addMask, removeMask } = useApp()
  const area = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>(HOME)
  const [draft, setDraft] = useState<Box | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const points = useRef(new Map<number, Point>())
  const gesture = useRef<{ start: Point; from: View; pinch?: { distance: number; mid: Point }; moved: boolean; multi: boolean } | null>(null)

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    setView(HOME)
    setSelected(null)
    setDraft(null)
  }, [page.id, page.imageUrl])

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
      setDraft(null)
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
      const a = toPage(g.start)
      const b = toPage(point)
      setDraft({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })
    } else if (view.zoom > 1) setView(clampView({ zoom: g.from.zoom, x: g.from.x + dx, y: g.from.y + dy }))
  }

  const up = (event: PointerEvent): void => {
    if (!points.current.delete(event.pointerId)) return
    const g = gesture.current
    if (points.current.size > 0 || !g) return
    gesture.current = null
    if (g.multi || event.type === 'pointercancel') {
      setDraft(null)
      return
    }
    const dx = event.clientX - g.start.x
    if (!g.moved) {
      const at = toPage(g.start)
      const hit = [...page.overlays].reverse().find((o) => at.x >= o.x && at.x <= o.x + o.width && at.y >= o.y && at.y <= o.y + o.height)
      setSelected(hit ? hit.id : null)
    } else if (masking) {
      if (draft && draft.width >= MIN_MASK && draft.height >= MIN_MASK) addMask(draft)
      setDraft(null)
      setSelected(null)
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

  return (
    <div className="page-area" ref={area} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div
        className="page-sheet"
        ref={sheet}
        style={{ width, height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        <img src={page.imageUrl} alt={`${index + 1}쪽`} draggable={false} />
        {page.overlays.map((overlay) => (
          <div key={overlay.id} className={overlay.id === selected ? 'mask selected' : 'mask'} style={place(overlay)}>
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
        {draft ? <div className="mask draft" style={place(draft)} /> : null}
      </div>
    </div>
  )
}
