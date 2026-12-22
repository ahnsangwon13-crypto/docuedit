import { useEffect, useRef, useState } from 'react'
import { formatPageNumberText } from '../lib/export'
import { useT } from '../lib/i18n'
import type { PageNumberConfig, PageNumberFormat, PageNumberPosition } from '../types'
import { IconClose } from './icons'

export interface PageNumberModalProps {
  initial?: PageNumberConfig
  totalPages: number
  onApply: (config: PageNumberConfig) => void
  onClear: () => void
  onClose: () => void
}

const DEFAULT_CONFIG: PageNumberConfig = {
  format: 'slash',
  position: 'bottom-center',
  start: 1,
  fontSize: 11,
  skipFirst: false,
  color: '#334155'
}

export function PageNumberModal({
  initial,
  totalPages,
  onApply,
  onClear,
  onClose
}: PageNumberModalProps) {
  const t = useT()
  const [format, setFormat] = useState<PageNumberFormat>(initial?.format ?? DEFAULT_CONFIG.format)
  const [position, setPosition] = useState<PageNumberPosition>(
    initial?.position ?? DEFAULT_CONFIG.position
  )
  const [start, setStart] = useState<number>(Math.max(1, initial?.start ?? DEFAULT_CONFIG.start))
  const [fontSize, setFontSize] = useState<number>(
    Math.min(16, Math.max(10, initial?.fontSize ?? DEFAULT_CONFIG.fontSize))
  )
  const [skipFirst, setSkipFirst] = useState<boolean>(initial?.skipFirst ?? DEFAULT_CONFIG.skipFirst)
  const color = initial?.color ?? DEFAULT_CONFIG.color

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

  const config: PageNumberConfig = {
    format,
    position,
    start: Math.max(1, Math.round(start) || 1),
    fontSize,
    skipFirst,
    color
  }

  const sampleIndex = skipFirst && totalPages > 1 ? 1 : 0
  const sampleText =
    formatPageNumberText({ ...config, skipFirst: false }, sampleIndex, Math.max(1, totalPages)) ?? '1'

  const previewAlign: React.CSSProperties =
    position === 'bottom-center'
      ? { bottom: 8, left: '50%', transform: 'translateX(-50%)' }
      : position === 'bottom-right'
        ? { bottom: 8, right: 12 }
        : position === 'bottom-left'
          ? { bottom: 8, left: 12 }
          : { top: 8, right: 12 }

  function handleApply(): void {
    onApply(config)
    onClose()
  }

  function handleClear(): void {
    onClear()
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
        aria-labelledby="pagenum-title"
        style={{ width: 'min(460px, calc(100% - 32px))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="pagenum-title">{t('pageNum.title')}</h2>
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

        <div style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
          {/* Mini page position preview */}
          <div
            aria-hidden="true"
            style={{
              position: 'relative',
              height: 84,
              borderRadius: 'var(--r-control)',
              border: '1px solid var(--line)',
              background: '#ffffff',
              userSelect: 'none'
            }}
          >
            <div
              style={{
                position: 'absolute',
                inset: '22px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                opacity: 0.25
              }}
            >
              <div style={{ height: 5, width: '65%', background: '#94a3b8', borderRadius: 2 }} />
              <div style={{ height: 5, width: '90%', background: '#94a3b8', borderRadius: 2 }} />
              <div style={{ height: 5, width: '78%', background: '#94a3b8', borderRadius: 2 }} />
            </div>
            <span
              style={{
                position: 'absolute',
                ...previewAlign,
                color,
                fontSize,
                fontWeight: 500,
                lineHeight: 1.2,
                whiteSpace: 'nowrap'
              }}
            >
              {sampleText}
            </span>
          </div>

          {/* Format */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('pageNum.format')}</span>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 6
              }}
              role="radiogroup"
              aria-label={t('pageNum.format')}
            >
              {(
                [
                  ['slash', '1 / 10'],
                  ['dash', '- 1 -'],
                  ['plain', '1'],
                  ['pageOf', 'Page 1 of 10']
                ] as const
              ).map(([value, label]) => {
                const active = format === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setFormat(value)}
                    style={{
                      height: 32,
                      padding: '0 10px',
                      borderRadius: 'var(--r-control)',
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--line-strong)'}`,
                      background: active ? 'var(--accent-fill)' : 'var(--field)',
                      color: active ? 'var(--accent-text)' : 'var(--text)',
                      fontSize: 12.5,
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

          {/* Position */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('pageNum.position')}</span>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 6
              }}
              role="radiogroup"
              aria-label={t('pageNum.position')}
            >
              {(
                [
                  ['bottom-center', t('pageNum.posBottomCenter')],
                  ['bottom-right', t('pageNum.posBottomRight')],
                  ['bottom-left', t('pageNum.posBottomLeft')],
                  ['top-right', t('pageNum.posTopRight')]
                ] as const
              ).map(([value, label]) => {
                const active = position === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setPosition(value)}
                    style={{
                      height: 32,
                      padding: '0 10px',
                      borderRadius: 'var(--r-control)',
                      border: `1px solid ${active ? 'var(--accent)' : 'var(--line-strong)'}`,
                      background: active ? 'var(--accent-fill)' : 'var(--field)',
                      color: active ? 'var(--accent-text)' : 'var(--text)',
                      fontSize: 12.5,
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

          {/* Start number & Font size */}
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 14, alignItems: 'end' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <label htmlFor="pagenum-start" style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('pageNum.start')}
              </label>
              <input
                id="pagenum-start"
                type="number"
                className="modal-password"
                min={1}
                max={9999}
                value={start}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  setStart(Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1)
                }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ color: 'var(--muted)' }}>{t('pageNum.fontSize')}</span>
                <span style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                  {fontSize}pt
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={16}
                step={1}
                value={fontSize}
                aria-label={t('pageNum.fontSize')}
                style={{ width: '100%', accentColor: 'var(--accent)', cursor: 'pointer' }}
                onChange={(e) => setFontSize(Number(e.target.value))}
              />
            </div>
          </div>

          {/* Skip cover page */}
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
              checked={skipFirst}
              style={{ accentColor: 'var(--accent)', width: 15, height: 15 }}
              onChange={(e) => setSkipFirst(e.target.checked)}
            />
            {t('pageNum.skipFirst')}
          </label>
        </div>

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="danger" disabled={!initial} onClick={handleClear}>
            {t('pageNum.remove')}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="primary" onClick={handleApply}>
              {t('common.apply')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
