import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../lib/i18n'
import type { PageItem, PageNumberConfig } from '../types'
import { IconClose } from './icons'

export interface PdfSaveModalProps {
  pages: PageItem[]
  defaultName: string
  pageNumbers?: PageNumberConfig
  initialTab?: 'optimize' | 'split'
  onSaveOptimized: (opts: { maxBytes: number; password?: string }) => Promise<void> | void
  onSplitSave: (groups: number[][]) => Promise<void> | void
  onClose: () => void
}

type ModalTab = 'optimize' | 'split'
type SplitMode = 'each' | 'everyN' | 'custom'

const SIZE_OPTIONS = [
  { key: 'orig', bytes: Infinity, labelKey: 'pdfSave.sizeOriginal' },
  { key: '20mb', bytes: 20 * 1024 * 1024, label: '20MB' },
  { key: '10mb', bytes: 10 * 1024 * 1024, label: '10MB' },
  { key: '5mb', bytes: 5 * 1024 * 1024, label: '5MB' },
  { key: '2mb', bytes: 2 * 1024 * 1024, label: '2MB' }
] as const

/**
 * Parses comma-separated 1-based range groups like "1-3, 4-6, 7" into 0-based page index arrays.
 * Returns null if syntax is invalid or any page falls outside 1..total.
 */
export function parseSplitGroups(input: string, total: number): number[][] | null {
  if (!Number.isInteger(total) || total < 1) return null
  const trimmed = input.trim()
  if (!trimmed) return null

  const groups: number[][] = []
  for (const rawPart of trimmed.split(',')) {
    const part = rawPart.trim()
    if (!part) return null

    const single = part.match(/^(\d+)$/)
    if (single) {
      const p = Number(single[1])
      if (!Number.isSafeInteger(p) || p < 1 || p > total) return null
      groups.push([p - 1])
      continue
    }

    const range = part.match(/^(\d+)\s*-\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 1 ||
        end < 1 ||
        start > total ||
        end > total ||
        start > end
      ) {
        return null
      }
      const indices: number[] = []
      for (let p = start; p <= end; p += 1) indices.push(p - 1)
      groups.push(indices)
      continue
    }

    return null
  }

  return groups.length > 0 ? groups : null
}

function formatGroupLabel(indices: number[]): string {
  if (indices.length === 1) return `${indices[0] + 1}`
  return `${indices[0] + 1}-${indices[indices.length - 1] + 1}`
}

export function PdfSaveModal({
  pages,
  defaultName,
  initialTab = 'optimize',
  onSaveOptimized,
  onSplitSave,
  onClose
}: PdfSaveModalProps) {
  const t = useT()
  const [tab, setTab] = useState<ModalTab>(initialTab)

  // Tab 1: Optimize & Encrypt
  const [maxBytes, setMaxBytes] = useState<number>(20 * 1024 * 1024)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  // Tab 2: Split PDF
  const [splitMode, setSplitMode] = useState<SplitMode>('each')
  const [step, setStep] = useState(2)
  const [customRanges, setCustomRanges] = useState(() =>
    pages.length > 1 ? `1-${Math.ceil(pages.length / 2)}, ${Math.ceil(pages.length / 2) + 1}-${pages.length}` : '1'
  )

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onCloseRef = useRef(onClose)
  const busyRef = useRef(busy)
  const pressedBackdrop = useRef(false)
  onCloseRef.current = onClose
  busyRef.current = busy

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!busyRef.current) onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const trimmedPw = password.trim()
  const passwordMismatch = trimmedPw.length > 0 && password !== confirmPassword

  const splitState = useMemo<{ groups: number[][]; error: string }>(() => {
    const total = pages.length
    if (total === 0) return { groups: [], error: '' }

    if (splitMode === 'each') {
      return { groups: pages.map((_, idx) => [idx]), error: '' }
    }

    if (splitMode === 'everyN') {
      const n = Math.max(1, Math.min(total, Math.floor(step) || 1))
      const groups: number[][] = []
      for (let i = 0; i < total; i += n) {
        const chunk: number[] = []
        for (let k = i; k < Math.min(total, i + n); k += 1) chunk.push(k)
        groups.push(chunk)
      }
      return { groups, error: '' }
    }

    const parsed = parseSplitGroups(customRanges, total)
    if (!parsed) {
      return { groups: [], error: t('pdfSave.rangeError', { total }) }
    }
    return { groups: parsed, error: '' }
  }, [pages, splitMode, step, customRanges, t])

  async function handleSaveOptimized(): Promise<void> {
    if (busy || passwordMismatch || pages.length === 0) return
    setBusy(true)
    setError(null)
    try {
      await onSaveOptimized({
        maxBytes,
        ...(trimmedPw ? { password: trimmedPw } : {})
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('pdfSave.saveError'))
    } finally {
      setBusy(false)
    }
  }

  async function handleSplitSave(): Promise<void> {
    if (busy || splitState.groups.length === 0 || splitState.error) return
    setBusy(true)
    setError(null)
    try {
      await onSplitSave(splitState.groups)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('pdfSave.splitError'))
    } finally {
      setBusy(false)
    }
  }

  const previewChips = splitState.groups.slice(0, 8).map(formatGroupLabel)

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-save-title"
        style={{ width: 'min(490px, calc(100% - 32px))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="pdf-save-title">{t('pdfSave.title')}</h2>
          <button
            type="button"
            className="modal-close"
            title={t('common.close')}
            aria-label={t('common.close')}
            disabled={busy}
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </div>

        <p className="modal-file" style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
          {defaultName} ({t('sidebar.pageCount', { count: pages.length })})
        </p>

        {/* Tab switcher */}
        <div className="print-seg" role="tablist" style={{ marginBottom: 16 }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'optimize'}
            className={tab === 'optimize' ? 'active' : ''}
            disabled={busy}
            onClick={() => {
              setTab('optimize')
              setError(null)
            }}
          >
            {t('pdfSave.tabOptimize')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'split'}
            className={tab === 'split' ? 'active' : ''}
            disabled={busy}
            onClick={() => {
              setTab('split')
              setError(null)
            }}
          >
            {t('pdfSave.tabSplit')}
          </button>
        </div>

        {tab === 'optimize' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('pdfSave.targetSize')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('pdfSave.targetSize')}>
                {SIZE_OPTIONS.map((opt) => {
                  const active = maxBytes === opt.bytes
                  const label = 'labelKey' in opt ? t(opt.labelKey) : opt.label
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={active ? 'active' : ''}
                      disabled={busy}
                      onClick={() => setMaxBytes(opt.bytes)}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="pdf-save-pw" style={{ fontSize: 12, color: 'var(--muted)' }}>
                {t('pdfSave.password')}
              </label>
              <input
                id="pdf-save-pw"
                type="password"
                className="modal-password"
                value={password}
                disabled={busy}
                autoComplete="new-password"
                placeholder={t('pdfSave.passwordPlaceholder')}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {trimmedPw.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label htmlFor="pdf-save-pw-confirm" style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {t('pdfSave.passwordConfirm')}
                </label>
                <input
                  id="pdf-save-pw-confirm"
                  type="password"
                  className="modal-password"
                  value={confirmPassword}
                  disabled={busy}
                  autoComplete="new-password"
                  placeholder={t('pdfSave.passwordConfirmPlaceholder')}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
                {passwordMismatch ? (
                  <p className="modal-error" role="alert" style={{ marginTop: 2 }}>
                    {t('pdfSave.passwordMismatch')}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('pdfSave.splitMode')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('pdfSave.splitMode')}>
                {(
                  [
                    ['each', t('pdfSave.splitEach')],
                    ['everyN', t('pdfSave.splitEveryN')],
                    ['custom', t('pdfSave.splitCustom')]
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={splitMode === mode}
                    className={splitMode === mode ? 'active' : ''}
                    disabled={busy}
                    onClick={() => setSplitMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {splitMode === 'everyN' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <label htmlFor="pdf-split-step" style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  {t('pdfSave.stepLabel')}
                </label>
                <input
                  id="pdf-split-step"
                  type="number"
                  className="modal-password"
                  style={{ width: 92 }}
                  min={1}
                  max={Math.max(1, pages.length)}
                  value={step}
                  disabled={busy}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    setStep(Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1)
                  }}
                />
              </div>
            ) : null}

            {splitMode === 'custom' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <input
                  type="text"
                  className="modal-password"
                  value={customRanges}
                  disabled={busy}
                  placeholder={t('pdfSave.rangePlaceholder')}
                  aria-label={t('pdfSave.splitCustom')}
                  onChange={(e) => setCustomRanges(e.target.value)}
                />
                {splitState.error ? (
                  <p className="modal-error" role="alert" style={{ marginTop: 0 }}>
                    {splitState.error}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Live split preview */}
            {splitState.groups.length > 0 && !splitState.error ? (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--r-control)',
                  border: '1px solid var(--line)',
                  background: 'var(--chrome)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6
                }}
              >
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text)' }}>
                  {t('pdfSave.splitSummary', { count: splitState.groups.length })}
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {previewChips.map((chip, idx) => (
                    <span
                      key={`${chip}-${idx}`}
                      style={{
                        padding: '2px 7px',
                        borderRadius: 4,
                        background: 'var(--surface)',
                        border: '1px solid var(--line)',
                        fontSize: 11.5,
                        color: 'var(--muted)'
                      }}
                    >
                      {t('pdfSave.pageRangeChip', { range: chip })}
                    </span>
                  ))}
                  {splitState.groups.length > previewChips.length ? (
                    <span style={{ fontSize: 11.5, color: 'var(--muted)', padding: '2px 4px' }}>
                      +{splitState.groups.length - previewChips.length}
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        )}

        {error ? (
          <p className="modal-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="modal-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </button>
          {tab === 'optimize' ? (
            <button
              type="button"
              className="primary"
              disabled={busy || passwordMismatch || pages.length === 0}
              onClick={() => void handleSaveOptimized()}
            >
              {busy ? t('common.processing') : t('common.save')}
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy || splitState.groups.length === 0 || Boolean(splitState.error)}
              onClick={() => void handleSplitSave()}
            >
              {busy ? t('common.processing') : t('pdfSave.saveToFolder')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
