import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { enhancePageImage, type QuadCorners, type ScanFilter } from '../../src/renderer/src/lib/scanEnhance'
import type { PageItem } from '../../src/renderer/src/types'
import { ItemShape } from './ItemViews'
import { isItem } from './items'
import { carryOverlays, isTextPdf, isWhole, LOOKS, maskedPicture, scannedSize, suggestCorners, wholePage } from './scan'
import { isConvex } from './sheetFinder'
import { useApp } from './store'

export type ScanStep = 'corners' | 'look'

const NAMES = ['왼쪽 위', '오른쪽 위', '오른쪽 아래', '왼쪽 아래']
/** How far from a corner a finger may land and still take it. */
const REACH = 56
const ROOM = 26
const LENS = 124
const LENS_ZOOM = 3
const PREVIEW_EDGE = 1300

export function ScanView({ page, step, setStep, onClose }: { page: PageItem; step: ScanStep; setStep: (step: ScanStep) => void; onClose: () => void }) {
  const { applyScan, sheets, setToast } = useApp()
  const [picture, setPicture] = useState<string | null>(null)
  const [found, setFound] = useState<QuadCorners | null>(null)
  const [corners, setCorners] = useState<QuadCorners>(wholePage)
  const [look, setLook] = useState<ScanFilter>(() => (isTextPdf(page) ? 'none' : 'document'))
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    let made = ''
    // An older message would cover the lower corners.
    setToast(null)
    void (async () => {
      try {
        const [url, sheet] = await Promise.all([maskedPicture(page), page.imageUrl in sheets ? sheets[page.imageUrl] : suggestCorners(page)])
        made = url
        if (!alive) return URL.revokeObjectURL(url)
        setPicture(url)
        setFound(sheet)
        if (sheet) setCorners(sheet)
        setReady(true)
      } catch {
        if (!alive) return
        setToast('이 페이지는 보정할 수 없습니다.')
        onClose()
      }
    })()
    return () => {
      alive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [page.imageUrl])

  return (
    <div className="scan">
      <header className="top">
        <button type="button" className="icon-button" onClick={() => (step === 'look' ? setStep('corners') : onClose())} aria-label={step === 'look' ? '모서리로 돌아가기' : '보정 그만두기'}>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 5-7 7 7 7" />
          </svg>
        </button>
        <h2>{step === 'corners' ? '종이 모서리 맞추기' : '보정 모양 고르기'}</h2>
        {step === 'corners' ? (
          <button type="button" className="save" disabled={!ready} onClick={() => setStep('look')}>
            다음
          </button>
        ) : (
          <button
            type="button"
            className="save"
            onClick={() => {
              onClose()
              void applyScan(page, corners, look)
            }}
          >
            적용
          </button>
        )}
      </header>
      {step === 'corners' ? (
        <>
          <CornerStage page={page} picture={picture} corners={corners} setCorners={setCorners} />
          <div className="scan-bar">
            <p>{!ready ? '종이를 찾는 중입니다.' : found ? '찾은 종이입니다. 다르면 동그라미를 끌어 맞춰 주세요.' : '종이를 찾지 못했습니다. 동그라미를 종이 모서리로 끌어 주세요.'}</p>
            <div className="mask-actions">
              <button type="button" className="secondary" disabled={!ready || isWhole(corners)} onClick={() => setCorners(wholePage())}>
                전체 사용
              </button>
              <button type="button" className="secondary" disabled={!found || corners === found} onClick={() => found && setCorners(found)}>
                찾은 종이로
              </button>
            </div>
          </div>
        </>
      ) : picture ? (
        <LookStage page={page} picture={picture} corners={corners} look={look} setLook={setLook} />
      ) : null}
    </div>
  )
}

function useSize(): [React.RefObject<HTMLDivElement | null>, { width: number; height: number }] {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => setSize({ width: el.clientWidth, height: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    const still = (event: TouchEvent): void => event.preventDefault()
    el.addEventListener('touchmove', still, { passive: false })
    return () => {
      observer.disconnect()
      el.removeEventListener('touchmove', still)
    }
  }, [])
  return [ref, size]
}

function CornerStage({ page, picture, corners, setCorners }: { page: PageItem; picture: string | null; corners: QuadCorners; setCorners: (corners: QuadCorners) => void }) {
  const [stage, size] = useSize()
  const [held, setHeld] = useState<number | null>(null)
  const grab = useRef<{ id: number; corner: number; dx: number; dy: number } | null>(null)
  const fit = Math.max(0, Math.min((size.width - ROOM * 2) / page.width, (size.height - ROOM * 2) / page.height))
  const width = page.width * fit
  const height = page.height * fit
  const left = (size.width - width) / 2
  const top = (size.height - height) / 2

  const put = (corner: number, x: number, y: number): void => {
    const next = corners.map((c) => ({ ...c })) as QuadCorners
    next[corner] = { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) }
    // A dented or crossed outline has no straightened version, so the corner stops there.
    if (isConvex(next, 0.004)) setCorners(next)
  }

  const down = (event: PointerEvent): void => {
    if (!picture || grab.current || !stage.current) return
    const rect = stage.current.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const gaps = corners.map((c) => Math.hypot(left + c.x * width - x, top + c.y * height - y))
    const corner = gaps.indexOf(Math.min(...gaps))
    if (gaps[corner] > REACH) return
    stage.current.setPointerCapture(event.pointerId)
    // The corner keeps its distance from the finger, so it stays visible and does not jump.
    grab.current = { id: event.pointerId, corner, dx: left + corners[corner].x * width - x, dy: top + corners[corner].y * height - y }
    setHeld(corner)
  }
  const move = (event: PointerEvent): void => {
    const g = grab.current
    if (!g || g.id !== event.pointerId || !stage.current) return
    const rect = stage.current.getBoundingClientRect()
    put(g.corner, (event.clientX - rect.left + g.dx - left) / width, (event.clientY - rect.top + g.dy - top) / height)
  }
  const up = (event: PointerEvent): void => {
    if (grab.current?.id !== event.pointerId) return
    if (event.type === 'pointerup') move(event)
    grab.current = null
    setHeld(null)
  }
  const nudge = (event: KeyboardEvent, corner: number): void => {
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[event.key]
    if (!by) return
    event.preventDefault()
    put(corner, corners[corner].x + by[0] * 0.005, corners[corner].y + by[1] * 0.005)
  }

  const outline = corners.map((c) => `${c.x * width},${c.y * height}`).join(' ')
  const lens = held === null ? null : corners[held]
  return (
    <div className="page-area scan-stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {picture ? (
        <div className="scan-picture" style={{ left, top, width, height }}>
          <img src={picture} alt="보정할 페이지" draggable={false} />
          <svg viewBox={`0 0 ${width || 1} ${height || 1}`} aria-hidden="true">
            <path d={`M0 0H${width}V${height}H0Z M${outline.split(' ').join('L')}Z`} fillRule="evenodd" className="shade" />
            <polygon points={outline} className="outline" />
          </svg>
          {corners.map((c, i) => (
            <button
              key={i}
              type="button"
              className={held === i ? 'corner held' : 'corner'}
              aria-label={`${NAMES[i]} 모서리`}
              data-x={c.x.toFixed(4)}
              data-y={c.y.toFixed(4)}
              style={{ left: c.x * width, top: c.y * height }}
              onKeyDown={(event) => nudge(event, i)}
            />
          ))}
        </div>
      ) : null}
      {picture && lens ? (
        // On the far side from the finger, which would otherwise cover it.
        <div className={lens.x < 0.5 ? 'lens right' : 'lens'} style={{ width: LENS, height: LENS }} aria-hidden="true">
          <div
            style={{
              width: width * LENS_ZOOM,
              height: height * LENS_ZOOM,
              backgroundImage: `url(${picture})`,
              transform: `translate(${LENS / 2 - lens.x * width * LENS_ZOOM}px, ${LENS / 2 - lens.y * height * LENS_ZOOM}px)`
            }}
          >
            <svg viewBox={`0 0 ${width || 1} ${height || 1}`}>
              <polygon points={outline} />
            </svg>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function LookStage({ page, picture, corners, look, setLook }: { page: PageItem; picture: string; corners: QuadCorners; look: ScanFilter; setLook: (look: ScanFilter) => void }) {
  const [stage, size] = useSize()
  const [shown, setShown] = useState<{ url: string; width: number; height: number; look: ScanFilter } | null>(null)
  const [before, setBefore] = useState(false)
  const made = useRef<string[]>([])

  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      void enhancePageImage(picture, { filter: look, brightness: 0, contrast: 0, corners }, PREVIEW_EDGE)
        .then((next) => {
          if (!alive) return URL.revokeObjectURL(next.url)
          made.current.push(next.url)
          setShown({ ...next, look })
        })
        .catch(() => undefined)
    }, 30)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [picture, look])
  useEffect(() => () => made.current.forEach((url) => URL.revokeObjectURL(url)), [])

  const after = useMemo(() => {
    if (!shown) return null
    const sheet = scannedSize(page, corners, shown.width, shown.height)
    return { ...page, ...sheet, overlays: carryOverlays(page, corners, sheet) }
  }, [shown, page, corners])
  const sheet = before ? page : after
  const fit = sheet ? Math.max(0, Math.min((size.width - 24) / sheet.width, (size.height - 24) / sheet.height)) : 0

  return (
    <>
      <div className="page-area" ref={stage}>
        {sheet && shown ? (
          <div className="page-sheet" data-look={before ? 'before' : shown.look} style={{ width: sheet.width * fit, height: sheet.height * fit, transform: 'translate(-50%, -50%)', transition: 'none' }}>
            <img src={before ? picture : shown.url} alt={before ? '보정 전' : '보정 후'} draggable={false} />
            {sheet.overlays.map((o) => (
              <div
                key={o.id}
                className={isItem(o) ? 'item' : 'mask'}
                style={{
                  left: `${(o.x / sheet.width) * 100}%`,
                  top: `${(o.y / sheet.height) * 100}%`,
                  width: `${(o.width / sheet.width) * 100}%`,
                  height: `${(o.height / sheet.height) * 100}%`,
                  background: o.type === 'erase' ? o.color : undefined
                }}
              >
                {isItem(o) ? <ItemShape item={o} page={sheet} /> : null}
              </div>
            ))}
          </div>
        ) : null}
        {!before && shown?.look !== look ? <p className="scan-wait">보정하는 중</p> : null}
        <button type="button" className="before" aria-pressed={before} onClick={() => setBefore(!before)}>
          {before ? '보정 후 보기' : '보정 전 보기'}
        </button>
      </div>
      <div className="scan-bar">
        {isTextPdf(page) ? <p>보정하면 이 쪽의 글자는 그림이 되어 복사할 수 없습니다.</p> : null}
        <div className="looks" role="group" aria-label="보정 모양">
          {LOOKS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={look === key}
              onClick={() => {
                setLook(key)
                setBefore(false)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
