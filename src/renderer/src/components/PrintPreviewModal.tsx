import { useEffect, useMemo, useRef, useState } from 'react'
import { renderPrintPreviewUrl, type PrintOrientation } from '../lib/export'
import { useT } from '../lib/i18n'
import { parsePageRange } from '../lib/printRange'
import { useStore } from '../store'
import { IconClose } from './icons'

export { parsePageRange }

type RangeMode = 'all' | 'current' | 'custom'
type MarginMm = 0 | 6 | 12
type DuplexMode = 'simplex' | 'longEdge' | 'shortEdge'

interface PrintPreviewModalProps {
  initialRange: 'all' | 'current'
  onClose: () => void
}

export function PrintPreviewModal({ initialRange, onClose }: PrintPreviewModalProps) {
  const t = useT()
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)
  const pageNumbers = useStore((s) => s.documents.find((doc) => doc.id === s.activeDocId)?.pageNumbers)

  const currentPageIndex = useMemo(() => {
    const idx = pages.findIndex((page) => page.id === selectedId)
    return idx >= 0 ? idx : 0
  }, [pages, selectedId])

  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const [deviceName, setDeviceName] = useState('')
  const [rangeMode, setRangeMode] = useState<RangeMode>(initialRange)
  const [customRange, setCustomRange] = useState('')
  const [orientation, setOrientation] = useState<PrintOrientation>('auto')
  const [marginMm, setMarginMm] = useState<MarginMm>(0)
  const [color, setColor] = useState(true)
  const [duplexMode, setDuplexMode] = useState<DuplexMode>('simplex')
  const [copies, setCopies] = useState(1)
  const [copiesText, setCopiesText] = useState('1')
  const [printing, setPrinting] = useState(false)
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({})

  const urlsRef = useRef<Map<string, string>>(new Map())
  const onCloseRef = useRef(onClose)
  const printingRef = useRef(printing)
  const pressedOnBackdrop = useRef(false)
  const customInputRef = useRef<HTMLInputElement>(null)

  onCloseRef.current = onClose
  printingRef.current = printing

  useEffect(() => {
    let alive = true
    void window.api?.listPrinters?.()
      .then((list) => {
        if (!alive || !Array.isArray(list)) return
        setPrinters(list)
        const def = list.find((item) => item.isDefault) ?? list[0]
        if (def) setDeviceName(def.name)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null

    function onKeyDown(event: KeyboardEvent): void {
      event.stopPropagation()
      const withCmd = event.ctrlKey || event.metaKey
      if (withCmd && event.code === 'KeyP') {
        event.preventDefault()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!printingRef.current) onCloseRef.current()
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      opener?.focus()
    }
  }, [])

  useEffect(() => {
    return () => {
      for (const url of urlsRef.current.values()) {
        URL.revokeObjectURL(url)
      }
      urlsRef.current.clear()
    }
  }, [])

  const rangeState = useMemo<{ indices: number[]; error: string }>(() => {
    if (pages.length === 0) return { indices: [], error: t('print.noPages') }
    if (rangeMode === 'all') {
      return { indices: pages.map((_, idx) => idx), error: '' }
    }
    if (rangeMode === 'current') {
      return { indices: [Math.min(currentPageIndex, pages.length - 1)], error: '' }
    }
    if (!customRange.trim()) {
      return { indices: [], error: '' }
    }
    const parsed = parsePageRange(customRange, pages.length)
    if (!parsed) {
      return {
        indices: [],
        error: t('print.rangeError', { total: pages.length })
      }
    }
    return { indices: parsed.map((num) => num - 1), error: '' }
  }, [pages, rangeMode, currentPageIndex, customRange, t])

  useEffect(() => {
    let cancelled = false
    const missing = rangeState.indices
      .map((index) => pages[index])
      .filter((page): page is (typeof pages)[number] => Boolean(page && !urlsRef.current.has(page.id)))

    if (missing.length === 0) return

    void (async () => {
      for (const page of missing) {
        if (cancelled) break
        if (urlsRef.current.has(page.id)) continue
        try {
          const idx = pages.findIndex((item) => item.id === page.id)
          const url = await renderPrintPreviewUrl(
            page,
            1100,
            pageNumbers && idx >= 0
              ? { pageNumbers, pageIndex: idx, totalPages: pages.length }
              : undefined
          )
          if (cancelled) {
            URL.revokeObjectURL(url)
            break
          }
          urlsRef.current.set(page.id, url)
          setPreviewUrls((prev) => ({ ...prev, [page.id]: url }))
        } catch {
          /* ignore individual preview failure */
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [pages, rangeState.indices, pageNumbers])

  const sheetCount = rangeState.indices.length
  const canPrint = !printing && sheetCount > 0 && !rangeState.error
  const subtitle =
    sheetCount === 0
      ? t('print.subtitleEmpty')
      : copies > 1
        ? t('print.subtitleCopies', { pages: sheetCount, copies, total: sheetCount * copies })
        : sheetCount === 1
          ? t('print.subtitleOnePage')
          : t('print.subtitlePages', { pages: sheetCount })

  const updateCopies = (next: number): void => {
    const clamped = Math.max(1, Math.min(99, Math.round(next)))
    setCopies(clamped)
    setCopiesText(String(clamped))
  }

  const runPrint = async (useSystemDialog: boolean): Promise<void> => {
    if (!canPrint) return
    setPrinting(true)
    try {
      const ok = await useStore.getState().printDocument({
        pageIndices: rangeState.indices,
        options: {
          deviceName: deviceName || undefined,
          copies,
          color,
          marginMm,
          duplexMode,
          orientation,
          useSystemDialog
        }
      })
      if (ok) onClose()
    } finally {
      setPrinting(false)
    }
  }

  return (
    <div
      className="modal-backdrop print-preview-backdrop"
      onMouseDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget && !printing) {
          onClose()
        }
      }}
    >
      <div
        className="print-preview-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-preview-title"
      >
        <div className="print-preview-stage" aria-label={t('print.previewStageAria')}>
          {sheetCount === 0 ? (
            <div className="print-preview-empty">
              {rangeState.error || t('print.enterRange')}
            </div>
          ) : (
            <div className="print-preview-sheets">
              {rangeState.indices.map((pageIndex, sheetIndex) => {
                const page = pages[pageIndex]
                if (!page) return null
                const landscape =
                  orientation === 'landscape'
                    ? true
                    : orientation === 'portrait'
                      ? false
                      : page.width > page.height
                const padPct = (marginMm / (landscape ? 297 : 210)) * 100
                const url = previewUrls[page.id]
                return (
                  <div className="print-sheet-wrap" key={`${page.id}-${sheetIndex}`}>
                    <div
                      className={`print-sheet ${landscape ? 'landscape' : 'portrait'}`}
                      style={{ padding: `${padPct}%` }}
                    >
                      {url ? (
                        <img
                          src={url}
                          alt={t('print.pagePreviewAlt', { n: pageIndex + 1 })}
                          className={color ? 'print-sheet-img' : 'print-sheet-img grayscale'}
                          draggable={false}
                        />
                      ) : (
                        <span className="print-sheet-loading">{t('print.rendering')}</span>
                      )}
                    </div>
                    <div className="print-sheet-label">
                      {sheetIndex + 1} / {sheetCount}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <aside className="print-preview-sidebar">
          <div className="print-preview-head">
            <div className="print-preview-title-group">
              <h2 id="print-preview-title">{t('print.title')}</h2>
              <p className="print-preview-sub">{subtitle}</p>
            </div>
            <button
              type="button"
              className="print-preview-close"
              title={t('common.close')}
              aria-label={t('common.close')}
              disabled={printing}
              onClick={onClose}
            >
              <IconClose size={16} />
            </button>
          </div>

          <div className="print-preview-controls">
            <div className="print-field">
              <label className="print-label" htmlFor="print-printer">
                {t('print.printer')}
              </label>
              <select
                id="print-printer"
                className="print-select"
                value={deviceName}
                disabled={printing}
                onChange={(event) => setDeviceName(event.target.value)}
              >
                {printers.length === 0 ? (
                  <option value="">{t('print.defaultPrinter')}</option>
                ) : (
                  printers.map((printer) => (
                    <option key={printer.name} value={printer.name}>
                      {printer.displayName || printer.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="print-field">
              <span className="print-label">{t('print.range')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('print.range')}>
                {(
                  [
                    ['all', t('print.rangeAll')],
                    ['current', t('print.rangeCurrent')],
                    ['custom', t('print.rangeCustom')]
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={rangeMode === value}
                    className={rangeMode === value ? 'active' : ''}
                    disabled={printing}
                    onClick={() => {
                      setRangeMode(value)
                      if (value === 'custom') {
                        window.setTimeout(() => customInputRef.current?.focus(), 0)
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {rangeMode === 'custom' ? (
                <div className="print-custom-range">
                  <input
                    ref={customInputRef}
                    type="text"
                    className={`print-input${rangeState.error ? ' invalid' : ''}`}
                    value={customRange}
                    placeholder={t('print.rangePlaceholder')}
                    aria-label={t('print.rangeInputAria')}
                    disabled={printing}
                    onChange={(event) => setCustomRange(event.target.value)}
                  />
                  {rangeState.error ? (
                    <p className="print-field-error" role="alert">
                      {rangeState.error}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="print-field">
              <span className="print-label">{t('print.orientation')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('print.orientation')}>
                {(
                  [
                    ['auto', t('print.orientAuto')],
                    ['portrait', t('print.orientPortrait')],
                    ['landscape', t('print.orientLandscape')]
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={orientation === value}
                    className={orientation === value ? 'active' : ''}
                    disabled={printing}
                    onClick={() => setOrientation(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="print-field">
              <span className="print-label">{t('print.margins')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('print.margins')}>
                {(
                  [
                    [0, t('print.marginNone')],
                    [6, t('print.marginNarrow')],
                    [12, t('print.marginDefault')]
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={marginMm === value}
                    className={marginMm === value ? 'active' : ''}
                    disabled={printing}
                    onClick={() => setMarginMm(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="print-field">
              <span className="print-label">{t('print.color')}</span>
              <div className="print-seg" role="radiogroup" aria-label={t('print.color')}>
                {(
                  [
                    [true, t('print.colorColor')],
                    [false, t('print.colorMono')]
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={String(value)}
                    type="button"
                    role="radio"
                    aria-checked={color === value}
                    className={color === value ? 'active' : ''}
                    disabled={printing}
                    onClick={() => setColor(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="print-field">
              <label className="print-label" htmlFor="print-duplex">
                {t('print.duplex')}
              </label>
              <select
                id="print-duplex"
                className="print-select"
                value={duplexMode}
                disabled={printing}
                onChange={(event) => setDuplexMode(event.target.value as DuplexMode)}
              >
                <option value="simplex">{t('print.duplexSimplex')}</option>
                <option value="longEdge">{t('print.duplexLong')}</option>
                <option value="shortEdge">{t('print.duplexShort')}</option>
              </select>
            </div>

            <div className="print-field">
              <label className="print-label" htmlFor="print-copies">
                {t('print.copies')}
              </label>
              <div className="print-copies">
                <button
                  type="button"
                  aria-label={t('print.copiesDec')}
                  disabled={printing || copies <= 1}
                  onClick={() => updateCopies(copies - 1)}
                >
                  −
                </button>
                <input
                  id="print-copies"
                  type="number"
                  min={1}
                  max={99}
                  value={copiesText}
                  disabled={printing}
                  onChange={(event) => {
                    const raw = event.target.value
                    setCopiesText(raw)
                    const parsed = Number(raw)
                    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 99) {
                      setCopies(parsed)
                    }
                  }}
                  onBlur={() => {
                    const parsed = Number(copiesText)
                    updateCopies(Number.isFinite(parsed) ? parsed : copies)
                  }}
                />
                <button
                  type="button"
                  aria-label={t('print.copiesInc')}
                  disabled={printing || copies >= 99}
                  onClick={() => updateCopies(copies + 1)}
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="print-preview-foot">
            <button
              type="button"
              className="print-btn-secondary"
              disabled={!canPrint}
              onClick={() => void runPrint(true)}
            >
              {t('print.systemDialog')}
            </button>
            <button
              type="button"
              className="print-btn-primary"
              disabled={!canPrint}
              onClick={() => void runPrint(false)}
            >
              {printing ? t('print.preparing') : t('print.submit')}
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}
