import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { Overlay, PageItem } from '../../src/renderer/src/types'
import { RUB_WIDTH } from './snap'
import { isPale } from './colors'
import { isItem, scaleItem, fitItem, type Item } from './items'
import { ItemShape } from './ItemViews'
import { useApp, viewCenter } from './store'

const MAX_ZOOM = 6
const TAP_SLOP = 8
/** Share of the width at each side where a tap turns the page. */
const TURN_ZONE = 0.28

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

/** One finger rubs a mask on (masking) or swipes to the next page (moves the page when zoomed); two fingers always zoom. */
export function PageView({ page, masking, onEditText }: { page: PageItem; masking: boolean; onEditText: () => void }) {
  const { pages, index, goTo, rub, prepare, settling, removeOverlay, updateItem, select: setSelected } = useApp()
  const selectedId = useApp((s) => s.selected)
  const selected = page.overlays.some((o) => o.id === selectedId) ? selectedId : null
  /** Text or signature following the finger; stored once, when the finger lifts. */
  const [held, setHeld] = useState<Item | null>(null)
  const editNext = useRef(false)
  const area = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<View>(HOME)
  const [draft, setDraft] = useState<[number, number][]>([])
  const drawn = useRef<[number, number][]>([])
  const [slide, setSlide] = useState(0)
  const [live, setLive] = useState(false)
  const points = useRef(new Map<number, Point>())
  const gesture = useRef<{ start: Point; from: View; pinch?: { distance: number; mid: Point }; moved: boolean; multi: boolean; sideways?: boolean; item?: Item; grip?: boolean; point?: Point } | null>(null)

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
    setHeld(null)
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

  useEffect(() => {
    if (!(fit > 0)) return
    viewCenter.x = page.width / 2 - view.x / (fit * view.zoom)
    viewCenter.y = page.height / 2 - view.y / (fit * view.zoom)
  }, [page, view, fit])

  const itemAt = (point: Point): Item | undefined => {
    const at = toPage(point)
    const slack = 10 / (fit * view.zoom)
    const items = page.overlays.filter(isItem).reverse()
    // The selected one wins where two overlap.
    return items.find((o) => o.id === selected && touches(o, at, slack)) ?? items.find((o) => touches(o, at, slack))
  }

  const clampView = (next: View): View => {
    const zoom = Math.max(1, Math.min(MAX_ZOOM, next.zoom))
    const roomX = Math.max(0, (width * zoom - size.width) / 2 + 24)
    const roomY = Math.max(0, (height * zoom - size.height) / 2 + 24)
    return zoom === 1
      ? HOME
      : { zoom, x: Math.max(-roomX, Math.min(roomX, next.x)), y: Math.max(-roomY, Math.min(roomY, next.y)) }
  }

  const toPage = (point: Point): Point => {
    // Worked out from the area, because the sheet itself may still be sliding into place.
    const rect = area.current!.getBoundingClientRect()
    const left = rect.left + rect.width / 2 + view.x - (width * view.zoom) / 2
    const top = rect.top + rect.height / 2 + view.y - (height * view.zoom) / 2
    return {
      x: Math.max(0, Math.min(page.width, (point.x - left) / (fit * view.zoom))),
      y: Math.max(0, Math.min(page.height, (point.y - top) / (fit * view.zoom)))
    }
  }

  const pinchOf = (): { distance: number; mid: Point } => {
    const [a, b] = [...points.current.values()]
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  }

  /** The item after the finger moved this far on screen, dragging it or its corner. */
  const pulled = (item: Item, grip: boolean, dx: number, dy: number): Item => {
    const unit = fit * view.zoom
    if (!grip) return fitItem({ ...item, x: item.x + dx / unit, y: item.y + dy / unit }, page)
    const { width: w, height: h } = item
    // How far the corner was pulled along the diagonal.
    const grow = ((dx / unit) * w + (dy / unit) * h) / (w * w + h * h)
    return scaleItem(item, Math.max(0.05, 1 + grow), page)
  }

  const down = (event: PointerEvent): void => {
    if ((event.target as Element).closest('button')) return
    area.current?.setPointerCapture(event.pointerId)
    const point = { x: event.clientX, y: event.clientY }
    points.current.set(event.pointerId, point)
    setLive(true)
    if (points.current.size === 1) {
      const grip = Boolean((event.target as Element).closest('.grip'))
      const item = masking ? undefined : grip ? page.overlays.filter(isItem).find((o) => o.id === selected) : itemAt(point)
      gesture.current = { start: point, from: view, moved: false, multi: false, item, grip }
    }
    else if (points.current.size === 2 && gesture.current) {
      clearDraft()
      setSlide(0)
      setHeld(null)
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
    if (!g.moved) g.sideways = Math.abs(dx) > Math.abs(dy)
    g.moved = true
    if (g.item) {
      setSelected(g.item.id)
      setHeld(pulled(g.item, Boolean(g.grip), dx, dy))
      return
    }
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
    else if (g.sideways) {
      // Past the first or last page it follows only a little, like the end of a photo album.
      const wall = (dx > 0 && index === 0) || (dx < 0 && index === pages.length - 1)
      setSlide(wall ? dx * 0.25 : dx)
    }
  }

  const up = (event: PointerEvent): void => {
    if (!points.current.delete(event.pointerId)) return
    const g = gesture.current
    if (points.current.size > 0 || !g) return
    gesture.current = null
    setLive(false)
    setSlide(0)
    setHeld(null)
    if (g.multi || event.type === 'pointercancel') {
      clearDraft()
      return
    }
    if (g.item) {
      // Where the finger lifted, which can be past the last movement that was drawn.
      if (g.moved) updateItem(pulled(g.item, Boolean(g.grip), event.clientX - g.start.x, event.clientY - g.start.y))
      else {
        // Opened from the click that follows, so that click cannot land on the editor instead.
        if (g.item.id === selected && g.item.type === 'text' && !g.grip) editNext.current = true
        else setSelected(g.item.id)
      }
      return
    }
    const dx = event.clientX - g.start.x
    if (!g.moved) {
      const at = toPage(g.start)
      const hit = [...page.overlays].reverse().find((o) => !isItem(o) && touches(o, at, 8 / (fit * view.zoom)))
      setSelected(hit ? hit.id : null)
      if (!hit && !selected && !masking && view.zoom === 1) {
        const rect = area.current!.getBoundingClientRect()
        const share = (g.start.x - rect.left) / rect.width
        if (share < TURN_ZONE) goTo(index - 1)
        else if (share > 1 - TURN_ZONE) goTo(index + 1)
      }
    } else if (masking) {
      void rub(drawn.current)
      clearDraft()
    } else if (g.from.zoom === 1 && g.sideways && Math.abs(dx) > 50) {
      goTo(index + (dx < 0 ? 1 : -1))
    }
  }

  const place = (box: Box, on: PageItem = page): React.CSSProperties => ({
    left: `${(box.x / on.width) * 100}%`,
    top: `${(box.y / on.height) * 100}%`,
    width: `${(box.width / on.width) * 100}%`,
    height: `${(box.height / on.height) * 100}%`
  })

  const strokes = [...settling.filter((item) => item.pageId === page.id).map((item) => item.points), ...(draft.length > 1 ? [draft] : [])]

  return (
    <div className={live ? 'page-area live' : 'page-area'} ref={area} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onClick={() => {
        if (editNext.current) onEditText()
        editNext.current = false
      }}
    >
      {/* The pages on both sides are kept ready, so a swipe shows them at once. */}
      {pages.slice(Math.max(0, index - 1), index + 2).map((item) => {
        const turn = pages.indexOf(item) - index
        const current = turn === 0
        const scale = Math.max(0, Math.min((size.width - 24) / item.width, (size.height - 24) / item.height))
        const x = turn * size.width + slide + (current ? view.x : 0)
        const y = current ? view.y : 0
        return (
      <div
        key={item.id}
        className={current ? 'page-sheet' : 'page-side'}
        aria-hidden={!current}
        style={{
          width: item.width * scale,
          height: item.height * scale,
          transform: `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${current ? view.zoom : 1})`
        }}
      >
        <img src={item.imageUrl} alt={current ? `${index + 1}쪽` : ''} draggable={false} />
        {item.overlays.map((stored) => {
          const overlay: Overlay = held?.id === stored.id ? held : stored
          if (isItem(overlay)) {
            const active = overlay.id === selected && !masking
            return (
              <div key={overlay.id} className={`item${active ? ' selected' : ''}${overlay.color && isPale(overlay.color) ? ' pale' : ''}`} style={{ ...place(overlay, item), outlineWidth: 2 / view.zoom }}>
                <ItemShape item={overlay} page={item} />
                {active ? <span className="grip" style={{ transform: `scale(${1 / view.zoom})` }} /> : null}
              </div>
            )
          }
          return (
          <div key={overlay.id} className={`mask${overlay.type === 'erase' && overlay.color === '#ffffff' ? ' white' : ''}${overlay.id === selected ? ' selected' : ''}`} style={place(overlay, item)}>
            {overlay.id === selected ? (
              <button
                type="button"
                className="mask-remove"
                style={{ transform: `translate(-50%, -130%) scale(${1 / view.zoom})` }}
                onClick={() => {
                  setSelected(null)
                  removeOverlay(overlay.id)
                }}
              >
                가림 해제
              </button>
            ) : null}
          </div>
          )
        })}
        {current && strokes.length ? (
          <svg className="rubbing" viewBox={`0 0 ${page.width} ${page.height}`} preserveAspectRatio="none" aria-hidden="true">
            {strokes.map((points, i) => (
              <polyline key={i} points={points.map((p) => p.join(',')).join(' ')} strokeWidth={RUB_WIDTH} />
            ))}
          </svg>
        ) : null}
      </div>
        )
      })}
      {!masking && !selected && view.zoom === 1 ? <TurnButtons className="turn" /> : null}
    </div>
  )
}

/** Previous and next buttons; the one that leads nowhere is left out. */
export function TurnButtons({ className }: { className: string }) {
  const { pages, index, goTo } = useApp()
  const arrow = (d: string): React.ReactNode => (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
  return (
    <>
      {index > 0 ? (
        <button type="button" className={`${className} previous`} aria-label="이전 쪽" onClick={() => goTo(index - 1)}>
          {arrow('m15 5-7 7 7 7')}
        </button>
      ) : null}
      {index < pages.length - 1 ? (
        <button type="button" className={`${className} next`} aria-label="다음 쪽" onClick={() => goTo(index + 1)}>
          {arrow('m9 5 7 7-7 7')}
        </button>
      ) : null}
    </>
  )
}
