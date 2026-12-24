import { useEffect, useRef, useState } from 'react'
import { useT } from '../lib/i18n'
import type { WatermarkConfig } from '../types'
import { IconClose } from './icons'

export interface WatermarkModalProps {
  initial?: WatermarkConfig
  hasAnyWatermark?: boolean
  onApply: (config: WatermarkConfig, scope: 'current' | 'all') => void
  onClear: (scope: 'current' | 'all') => void
  onClose: () => void
}

const PRESET_KEYS = [
  'watermark.presetCopy',
  'watermark.presetConfidential',
  'watermark.presetSubmission',
  'watermark.presetSecret'
] as const

const COLORS = [
  { value: '#64748b', labelKey: 'color.gray' },
  { value: '#1d4ed8', labelKey: 'color.blue' },
  { value: '#dc2626', labelKey: 'color.red' }
] as const

const DEFAULT_CONFIG: Omit<WatermarkConfig, 'text'> = {
  color: '#64748b',
  opacity: 0.22,
  angle: -45,
  size: 'medium',
  tiled: false
}

export function WatermarkModal({
  initial,
  hasAnyWatermark = Boolean(initial?.text),
  onApply,
  onClear,
  onClose
}: WatermarkModalProps) {
  const t = useT()
  const [text, setText] = useState(() => initial?.text ?? t('watermark.presetCopy'))
  const [color, setColor] = useState(initial?.color ?? DEFAULT_CONFIG.color)
  const [opacity, setOpacity] = useState(
    Math.min(0.5, Math.max(0.1, initial?.opacity ?? DEFAULT_CONFIG.opacity))
  )
  const [angle, setAngle] = useState<number>(initial?.angle === 0 ? 0 : -45)
  const [size, setSize] = useState<WatermarkConfig['size']>(initial?.size ?? DEFAULT_CONFIG.size)
  const [tiled, setTiled] = useState<boolean>(initial?.tiled ?? DEFAULT_CONFIG.tiled)
  const [scope, setScope] = useState<'current' | 'all'>('all')

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const pressedBackdrop = useRef(false)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const trimmed = text.trim()
  const previewFontSize = size === 'small' ? 14 : size === 'large' ? 26 : 19

  function handleApply(): void {
    if (!trimmed) return
    onApply({ text: trimmed, color, opacity, angle, size, tiled }, scope)
    onClose()
  }

  function handleClear(): void {
    onClear(scope)
    onClose()
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="watermark-title"
        style={{ width: 'min(480px, calc(100% - 32px))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="watermark-title">{t('watermark.title')}</h2>
          <button
            type="button"
            className="modal-close"
            title={t('common.close')}
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Live mini preview */}
          <div
            aria-hidden="true"
            style={{
              position: 'relative',
              height: 92,
              borderRadius: 'var(--r-control)',
              border: '1px solid var(--line)',
              background: '#ffffff',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              userSelect: 'none'
            }}
          >
            {trimmed ? (
              tiled ? (
                <div
                  style={{
                    position: 'absolute',
                    inset: -60,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    alignItems: 'center',
                    justifyItems: 'center',
                    gap: 14,
                    transform: `rotate(${angle}deg)`,
                    color,
                    opacity,
                    fontWeight: 700,
                    fontSize: Math.max(11, previewFontSize * 0.72),
                    whiteSpace: 'nowrap'
                  }}
                >
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <span key={idx}>{trimmed}</span>
                  ))}
                </div>
              ) : (
                <span
                  style={{
                    transform: `rotate(${angle}deg)`,
                    color,
                    opacity,
                    fontWeight: 700,
                    fontSize: previewFontSize,
                    whiteSpace: 'nowrap'
                  }}
                >
                  {trimmed}
                </span>
              )
            ) : (
              <span style={{ color: '#9ca3af', fontSize: 12 }}>{t('watermark.textPlaceholder')}</span>
            )}
          </div>

          {/* Presets */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('watermark.presets')}</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {PRESET_KEYS.map((presetKey) => {
                const preset = t(presetKey)
                const active = text === preset
                return (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => setText(preset)}
                    style={{
                      height: 28,
                      padding: '0 10px',
                      borderRadius: 'var(--r-control)',
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--line-strong)'}`,
                      background: active ? 'var(--accent-fill)' : 'transparent',
                      color: active ? 'var(--accent-text)' : 'var(--text)',
                      fontSize: 12.5,
                      fontWeight: active ? 600 : 400,
                      cursor: 'pointer'
                    }}
                  >
                    {preset}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Text input */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <label htmlFor="watermark-text" style={{ fontSize: 12, color: 'var(--muted)' }}>
              {t('watermark.text')}
            </label>
            <input
              id="watermark-text"
              type="text"
              className="modal-password"
              value={text}
              maxLength={40}
              placeholder={t('watermark.textPlaceholder')}
              onChange={(e) => setText(e.target.value)}
            />
          </div>

          {/* Color & Opacity */}
          <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 16, alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('watermark.color')}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                {COLORS.map((item) => {
                  const colorLabel = t(item.labelKey)
                  return (
                    <button
                      key={item.value}
                      type="button"
                      className={`sig-color-btn${color === item.value ? ' active' : ''}`}
                      title={colorLabel}
                      aria-label={colorLabel}
                      aria-pressed={color === item.value}
                      onClick={() => setColor(item.value)}
                    >
                      <span className="sig-color-swatch" style={{ backgroundColor: item.value }} />
                    </button>
                  )
                })}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: 'var(--muted)' }}>{t('watermark.opacity')}</span>
                <span style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                  {Math.round(opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={50}
                step={1}
                value={Math.round(opacity * 100)}
                aria-label={t('watermark.opacity')}
                style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
              />
            </div>
          </div>

          {/* Angle & Pattern */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('watermark.angle')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('watermark.angle')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={angle === -45}
                  className={angle === -45 ? 'active' : ''}
                  onClick={() => setAngle(-45)}
                >
                  -45°
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={angle === 0}
                  className={angle === 0 ? 'active' : ''}
                  onClick={() => setAngle(0)}
                >
                  0°
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('watermark.pattern')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('watermark.pattern')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!tiled}
                  className={!tiled ? 'active' : ''}
                  onClick={() => setTiled(false)}
                >
                  {t('watermark.patternCenter')}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={tiled}
                  className={tiled ? 'active' : ''}
                  onClick={() => setTiled(true)}
                >
                  {t('watermark.patternTiled')}
                </button>
              </div>
            </div>
          </div>

          {/* Size & Scope */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('watermark.size')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('watermark.size')}>
                {(
                  [
                    ['small', t('watermark.sizeSmall')],
                    ['medium', t('watermark.sizeMedium')],
                    ['large', t('watermark.sizeLarge')]
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={size === val}
                    className={size === val ? 'active' : ''}
                    onClick={() => setSize(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('watermark.scope')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('watermark.scope')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={scope === 'current'}
                  className={scope === 'current' ? 'active' : ''}
                  onClick={() => setScope('current')}
                >
                  {t('watermark.scopeCurrent')}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={scope === 'all'}
                  className={scope === 'all' ? 'active' : ''}
                  onClick={() => setScope('all')}
                >
                  {t('watermark.scopeAll')}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="danger"
            disabled={!hasAnyWatermark}
            onClick={handleClear}
          >
            {t('watermark.remove')}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="primary" disabled={!trimmed} onClick={handleApply}>
              {t('common.apply')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
