import { useEffect, useRef, useState } from 'react'
import { useT } from '../lib/i18n'
import {
  DEFAULT_CORNERS,
  enhancePageImage,
  type QuadCorners,
  type ScanFilter,
  type ScanOptions
} from '../lib/scanEnhance'
import type { PageItem } from '../types'
import { IconClose } from './icons'

export interface ScanEnhanceModalProps {
  page: PageItem
  onApply: (enhanced: { url: string; width: number; height: number }) => void
  onClose: () => void
}

const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'] as const

function cloneDefaultCorners(): QuadCorners {
  return [
    { ...DEFAULT_CORNERS[0] },
    { ...DEFAULT_CORNERS[1] },
    { ...DEFAULT_CORNERS[2] },
    { ...DEFAULT_CORNERS[3] }
  ]
}

export function ScanEnhanceModal({ page, onApply, onClose }: ScanEnhanceModalProps) {
  const t = useT()
  const [filter, setFilter] = useState<ScanFilter>('document')
  const [brightness, setBrightness] = useState(0)
  const [contrast, setContrast] = useState(0)
  const [usePerspective, setUsePerspective] = useState(false)
  const [editingCorners, setEditingCorners] = useState(false)
  const [corners, setCorners] = useState<QuadCorners>(() => cloneDefaultCorners())
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [rendering, setRendering] = useState(false)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const previewUrlRef = useRef<string | null>(null)
  const stageBoxRef = useRef<HTMLDivElement>(null)
  const draggingCorner = useRef<number | null>(null)
  const onCloseRef = useRef(onClose)
  const applyingRef = useRef(applying)
  const pressedBackdrop = useRef(false)

  onCloseRef.current = onClose
  applyingRef.current = applying

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!applyingRef.current) onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
      }
    }
  }, [])

  // Debounced live preview whenever options change (when not actively editing source corners)
  useEffect(() => {
    if (usePerspective && editingCorners) return
    let cancelled = false
    setRendering(true)
    setError(null)

    const timer = window.setTimeout(() => {
      const opts: ScanOptions = {
        filter,
        brightness,
        contrast,
        corners: usePerspective ? corners : undefined
      }
      void enhancePageImage(page.imageUrl, opts, 900)
        .then((res) => {
          if (cancelled) {
            URL.revokeObjectURL(res.url)
            return
          }
          if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
          previewUrlRef.current = res.url
          setPreviewUrl(res.url)
          setRendering(false)
        })
        .catch((err) => {
          if (cancelled) return
          setRendering(false)
          setError(err instanceof Error ? err.message : t('scan.previewError'))
        })
    }, 120)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [page.imageUrl, filter, brightness, contrast, usePerspective, editingCorners, corners, t])

  function updateCornerFromPointer(clientX: number, clientY: number, index: number): void {
    const box = stageBoxRef.current?.getBoundingClientRect()
    if (!box || box.width <= 0 || box.height <= 0) return
    const nx = Math.max(0, Math.min(1, (clientX - box.left) / box.width))
    const ny = Math.max(0, Math.min(1, (clientY - box.top) / box.height))
    setCorners((prev) => {
      const next: QuadCorners = [
        { ...prev[0] },
        { ...prev[1] },
        { ...prev[2] },
        { ...prev[3] }
      ]
      next[index] = { x: nx, y: ny }
      return next
    })
  }

  function onHandlePointerDown(index: number, event: React.PointerEvent<HTMLDivElement>): void {
    event.preventDefault()
    event.stopPropagation()
    draggingCorner.current = index
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onHandlePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (draggingCorner.current === null) return
    updateCornerFromPointer(event.clientX, event.clientY, draggingCorner.current)
  }

  function onHandlePointerUp(event: React.PointerEvent<HTMLDivElement>): void {
    if (draggingCorner.current === null) return
    draggingCorner.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  async function handleApply(): Promise<void> {
    if (applying) return
    setApplying(true)
    setError(null)
    try {
      const opts: ScanOptions = {
        filter,
        brightness,
        contrast,
        corners: usePerspective ? corners : undefined
      }
      const enhanced = await enhancePageImage(page.imageUrl, opts)
      onApply(enhanced)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('scan.applyError'))
    } finally {
      setApplying(false)
    }
  }

  const showCornerEditor = usePerspective && editingCorners
  const displaySrc = showCornerEditor ? page.imageUrl : (previewUrl ?? page.imageUrl)

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget && !applying) onClose()
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="scan-enhance-title"
        style={{
          width: 'min(820px, calc(100% - 32px))',
          maxHeight: 'calc(100vh - 36px)',
          display: 'flex',
          flexDirection: 'column'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="scan-enhance-title">{t('scan.title')}</h2>
          <button
            type="button"
            className="modal-close"
            title={t('common.close')}
            aria-label={t('common.close')}
            disabled={applying}
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 248px',
            gap: 16,
            minHeight: 0,
            flex: 1
          }}
        >
          {/* Preview stage */}
          <div
            style={{
              position: 'relative',
              background: 'var(--chrome)',
              border: '1px solid var(--line)',
              borderRadius: 'var(--r-control)',
              minHeight: 360,
              maxHeight: '62vh',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
              overflow: 'hidden',
              userSelect: 'none'
            }}
          >
            <div
              ref={stageBoxRef}
              style={{
                position: 'relative',
                display: 'inline-flex',
                maxWidth: '100%',
                maxHeight: '100%'
              }}
            >
              <img
                src={displaySrc}
                alt={t('scan.title')}
                draggable={false}
                style={{
                  display: 'block',
                  maxWidth: '100%',
                  maxHeight: 'calc(62vh - 34px)',
                  width: 'auto',
                  height: 'auto',
                  objectFit: 'contain',
                  borderRadius: 2,
                  boxShadow: '0 2px 12px rgba(0,0,0,0.3)'
                }}
              />

              {showCornerEditor ? (
                <>
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      pointerEvents: 'none'
                    }}
                  >
                    <polygon
                      points={corners.map((c) => `${c.x * 100},${c.y * 100}`).join(' ')}
                      fill="rgba(49, 130, 246, 0.14)"
                      stroke="#3182f6"
                      strokeWidth="0.7"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  {corners.map((pt, idx) => (
                    <div
                      key={CORNER_LABELS[idx]}
                      role="slider"
                      tabIndex={0}
                      aria-label={CORNER_LABELS[idx]}
                      aria-valuenow={Math.round(pt.x * 100)}
                      onPointerDown={(e) => onHandlePointerDown(idx, e)}
                      onPointerMove={onHandlePointerMove}
                      onPointerUp={onHandlePointerUp}
                      style={{
                        position: 'absolute',
                        left: `${pt.x * 100}%`,
                        top: `${pt.y * 100}%`,
                        width: 22,
                        height: 22,
                        marginLeft: -11,
                        marginTop: -11,
                        borderRadius: '50%',
                        background: 'var(--accent)',
                        border: '2.5px solid #ffffff',
                        boxShadow: '0 1px 6px rgba(0,0,0,0.45)',
                        cursor: 'grab',
                        touchAction: 'none'
                      }}
                    />
                  ))}
                </>
              ) : null}
            </div>

            {rendering && !showCornerEditor ? (
              <div
                style={{
                  position: 'absolute',
                  bottom: 10,
                  right: 10,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'rgba(0,0,0,0.68)',
                  color: '#fff',
                  fontSize: 11.5
                }}
              >
                {t('scan.rendering')}
              </div>
            ) : null}
          </div>

          {/* Controls sidebar */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('scan.filter')}</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} role="radiogroup">
                {(
                  [
                    ['none', t('scan.filterNone')],
                    ['document', t('scan.filterDocument')],
                    ['bw', t('scan.filterBw')]
                  ] as const
                ).map(([value, label]) => {
                  const active = filter === value
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={applying}
                      onClick={() => {
                        setFilter(value)
                        if (editingCorners) setEditingCorners(false)
                      }}
                      style={{
                        height: 34,
                        padding: '0 12px',
                        textAlign: 'left',
                        borderRadius: 'var(--r-control)',
                        border: `1px solid ${active ? 'var(--accent)' : 'var(--line-strong)'}`,
                        background: active ? 'var(--accent-fill)' : 'var(--field)',
                        color: active ? 'var(--accent-text)' : 'var(--text)',
                        fontSize: 13,
                        fontWeight: active ? 600 : 400,
                        cursor: 'pointer'
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Brightness */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: 'var(--muted)' }}>{t('scan.brightness')}</span>
                <span style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                  {brightness > 0 ? `+${brightness}` : brightness}
                </span>
              </div>
              <input
                type="range"
                min={-40}
                max={40}
                step={1}
                value={brightness}
                disabled={applying}
                aria-label={t('scan.brightness')}
                style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
                onDoubleClick={() => setBrightness(0)}
                onChange={(e) => {
                  setBrightness(Number(e.target.value))
                  if (editingCorners) setEditingCorners(false)
                }}
              />
            </div>

            {/* Contrast */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: 'var(--muted)' }}>{t('scan.contrast')}</span>
                <span style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                  {contrast > 0 ? `+${contrast}` : contrast}
                </span>
              </div>
              <input
                type="range"
                min={-40}
                max={40}
                step={1}
                value={contrast}
                disabled={applying}
                aria-label={t('scan.contrast')}
                style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
                onDoubleClick={() => setContrast(0)}
                onChange={(e) => {
                  setContrast(Number(e.target.value))
                  if (editingCorners) setEditingCorners(false)
                }}
              />
            </div>

            {/* 4-corner perspective warp */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                paddingTop: 10,
                borderTop: '1px solid var(--line)'
              }}
            >
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  color: 'var(--text)',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}
              >
                <input
                  type="checkbox"
                  checked={usePerspective}
                  disabled={applying}
                  style={{ accentColor: 'var(--accent)', width: 15, height: 15 }}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setUsePerspective(checked)
                    setEditingCorners(checked)
                  }}
                />
                {t('scan.perspective')}
              </label>

              {usePerspective ? (
                <>
                  <p style={{ margin: 0, fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.45 }}>
                    {t('scan.perspectiveHint')}
                  </p>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => setEditingCorners((prev) => !prev)}
                      style={{
                        flex: 1,
                        height: 30,
                        padding: '0 8px',
                        borderRadius: 'var(--r-control)',
                        border: '1px solid var(--line-strong)',
                        background: editingCorners ? 'var(--accent-fill)' : 'transparent',
                        color: editingCorners ? 'var(--accent-text)' : 'var(--text)',
                        fontSize: 12,
                        cursor: 'pointer'
                      }}
                    >
                      {editingCorners ? t('scan.previewResult') : t('scan.editCorners')}
                    </button>
                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => setCorners(cloneDefaultCorners())}
                      style={{
                        height: 30,
                        padding: '0 9px',
                        borderRadius: 'var(--r-control)',
                        border: '1px solid var(--line-strong)',
                        background: 'transparent',
                        color: 'var(--text)',
                        fontSize: 12,
                        cursor: 'pointer'
                      }}
                    >
                      {t('scan.resetCorners')}
                    </button>
                  </div>
                </>
              ) : null}
            </div>

            {error ? (
              <p className="modal-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            disabled={applying}
            onClick={() => {
              setFilter('none')
              setBrightness(0)
              setContrast(0)
              setUsePerspective(false)
              setEditingCorners(false)
              setCorners(cloneDefaultCorners())
            }}
          >
            {t('common.reset')}
          </button>
          <button type="button" disabled={applying} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="primary" disabled={applying} onClick={() => void handleApply()}>
            {applying ? t('scan.applying') : t('common.apply')}
          </button>
        </div>
      </div>
    </div>
  )
}
