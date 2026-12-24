import { useEffect, useRef, useState } from 'react'
import { useT } from '../lib/i18n'
import {
  deleteSavedStamp,
  loadSavedStamps,
  removeWhiteBackground,
  saveStamp,
  shrinkStampDataUrl,
  type SavedStamp
} from '../lib/stampStore'
import { useStore } from '../store'
import { IconClose, IconPen } from './icons'

interface SignatureModalProps {
  onClose: () => void
}

const PEN_WIDTHS = [
  { value: 1.8, labelKey: 'sig.penThin' },
  { value: 2.6, labelKey: 'sig.penMedium' },
  { value: 4.0, labelKey: 'sig.penThick' }
] as const

const PEN_COLORS = [
  { value: '#111827', labelKey: 'color.black' },
  { value: '#1d4ed8', labelKey: 'color.blue' },
  { value: '#dc2626', labelKey: 'color.red' }
] as const

export function SignatureModal({ onClose }: SignatureModalProps) {
  const t = useT()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const loadedImageRef = useRef<HTMLImageElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [stamps, setStamps] = useState<SavedStamp[]>(() => loadSavedStamps())
  const [transparentBg, setTransparentBg] = useState(true)
  const [hasLoadedImage, setHasLoadedImage] = useState(false)
  const [hasInk, setHasInk] = useState(false)
  const [penWidth, setPenWidth] = useState<number>(2.6)
  const [penColor, setPenColor] = useState<string>('#111827')
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [vaultError, setVaultError] = useState<string | null>(null)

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

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = canvas.clientWidth * ratio
    canvas.height = canvas.clientHeight * ratio
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111827'
  }, [])

  function drawLoadedImage(image: HTMLImageElement, stripWhite: boolean): void {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = window.devicePixelRatio || 1
    const cw = canvas.clientWidth
    const ch = canvas.clientHeight
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    // Keep original aspect ratio centered inside the pad.
    const scale = Math.min(cw / Math.max(1, image.naturalWidth), ch / Math.max(1, image.naturalHeight))
    const dw = image.naturalWidth * scale
    const dh = image.naturalHeight * scale
    const dx = (cw - dw) / 2
    const dy = (ch - dh) / 2
    if (stripWhite) {
      const cleanedUrl = removeWhiteBackground(image, image.naturalWidth, image.naturalHeight)
      const cleaned = new Image()
      cleaned.onload = () => {
        ctx.drawImage(cleaned, dx, dy, dw, dh)
      }
      cleaned.src = cleanedUrl
    } else {
      ctx.drawImage(image, dx, dy, dw, dh)
    }
    void ratio
  }

  function point(event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>): void {
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
    loadedImageRef.current = null
    setHasLoadedImage(false)
    drawing.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    const { x, y } = point(event)
    ctx.lineWidth = penWidth
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = penColor
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 0.01, y)
    ctx.stroke()
    setHasInk(true)
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>): void {
    if (!drawing.current) return
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
    ctx.lineWidth = penWidth
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = penColor
    const { x, y } = point(event)
    ctx.lineTo(x, y)
    ctx.stroke()
    setHasInk(true)
  }

  function onPointerUp(): void {
    drawing.current = false
  }

  function clear(): void {
    loadedImageRef.current = null
    setHasLoadedImage(false)
    setHasInk(false)
    setVaultError(null)
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
  }

  function exportCanvasDataUrl(): string | null {
    const loaded = loadedImageRef.current
    if (loaded) {
      if (transparentBg) return removeWhiteBackground(loaded, loaded.naturalWidth, loaded.naturalHeight)
      const off = document.createElement('canvas')
      off.width = loaded.naturalWidth
      off.height = loaded.naturalHeight
      const octx = off.getContext('2d')
      if (!octx) return null
      octx.drawImage(loaded, 0, 0)
      return off.toDataURL('image/png')
    }
    const canvas = canvasRef.current
    if (!canvas) return null
    return canvas.toDataURL('image/png')
  }

  function confirm(): void {
    if (!hasInk) return
    const dataUrl = exportCanvasDataUrl()
    if (!dataUrl) return
    useStore.getState().setPendingSignature(dataUrl)
    onClose()
  }

  async function saveToVault(): Promise<void> {
    if (saving || !hasInk) return
    const rawDataUrl = exportCanvasDataUrl()
    if (!rawDataUrl) return
    setSaving(true)
    try {
      const dataUrl = await shrinkStampDataUrl(rawDataUrl, 600)
      const fallbackLabel =
        label.trim() ||
        t('sig.defaultName', { n: stamps.filter((item) => item.dataUrl !== dataUrl).length + 1 })
      const result = saveStamp(dataUrl, fallbackLabel)
      setStamps(result.stamps)
      if (result.saved) {
        setVaultError(null)
        setLabel('')
        useStore.getState().setToast(t('sig.savedToast'))
      } else {
        const message =
          result.reason && !result.reason.includes('용량')
            ? t('sig.vaultSaveFailed')
            : t('sig.vaultFull')
        setVaultError(message)
        useStore.getState().setToast(message)
      }
    } finally {
      setSaving(false)
    }
  }

  function pickSaved(stamp: SavedStamp): void {
    useStore.getState().setPendingSignature(stamp.dataUrl)
    onClose()
  }

  function loadImage(event: React.ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setVaultError(null)
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      loadedImageRef.current = image
      setHasLoadedImage(true)
      setHasInk(true)
      if (!label) setLabel(file.name.replace(/\.[^.]+$/, '').slice(0, 14))
      drawLoadedImage(image, transparentBg)
      URL.revokeObjectURL(url)
    }
    image.src = url
  }

  function toggleTransparent(checked: boolean): void {
    setTransparentBg(checked)
    if (loadedImageRef.current) drawLoadedImage(loadedImageRef.current, checked)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal signature-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="signature-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="signature-title">{t('sig.title')}</h2>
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
        {stamps.length > 0 ? (
          <div className="stamp-vault">
            <p className="stamp-vault-label">{t('sig.vaultLabel')}</p>
            <div className="stamp-vault-list">
              {stamps.map((stamp) => (
                <div key={stamp.id} className="stamp-chip">
                  <button type="button" className="stamp-chip-pick" onClick={() => pickSaved(stamp)} title={stamp.label}>
                    <img src={stamp.dataUrl} alt={stamp.label} />
                    <span>{stamp.label}</span>
                  </button>
                  <button
                    type="button"
                    className="stamp-chip-del"
                    title={t('sig.deleteFromVault')}
                    aria-label={t('sig.deleteItemAria', { name: stamp.label })}
                    onClick={() => {
                      setStamps(deleteSavedStamp(stamp.id))
                      setVaultError(null)
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <div className="sig-pen-bar" role="toolbar" aria-label={t('sig.penSettings')}>
          <div className="sig-pen-group" role="group" aria-label={t('sig.penWidth')}>
            <IconPen size={15} />
            {PEN_WIDTHS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`sig-pen-btn${penWidth === item.value ? ' active' : ''}`}
                aria-pressed={penWidth === item.value}
                onClick={() => setPenWidth(item.value)}
              >
                {t(item.labelKey)}
              </button>
            ))}
          </div>
          <div className="sig-pen-colors" role="group" aria-label={t('sig.penColor')}>
            {PEN_COLORS.map((item) => {
              const colorLabel = t(item.labelKey)
              return (
                <button
                  key={item.value}
                  type="button"
                  className={`sig-color-btn${penColor === item.value ? ' active' : ''}`}
                  title={colorLabel}
                  aria-label={colorLabel}
                  aria-pressed={penColor === item.value}
                  onClick={() => setPenColor(item.value)}
                >
                  <span className="sig-color-swatch" style={{ backgroundColor: item.value }} />
                </button>
              )
            })}
          </div>
        </div>
        <canvas
          ref={canvasRef}
          className={`sig-pad${transparentBg ? ' checkerboard' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
        <div className="signature-options">
          <label className="signature-check">
            <input
              type="checkbox"
              checked={transparentBg}
              onChange={(event) => toggleTransparent(event.target.checked)}
              disabled={!hasLoadedImage}
            />
            {t('sig.transparentBg')}
          </label>
          <div className="signature-save-row">
            <input
              type="text"
              className="signature-name-input"
              placeholder={t('sig.namePlaceholder')}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
            <button type="button" onClick={() => void saveToVault()} disabled={saving || !hasInk}>
              {t('sig.saveToVault')}
            </button>
          </div>
          {vaultError ? (
            <p className="modal-error" role="alert">
              {vaultError}
            </p>
          ) : null}
        </div>
        <div className="modal-actions">
          <label className="sign-file">
            {t('sig.openImage')}
            <input type="file" accept="image/png,image/jpeg" onChange={loadImage} />
          </label>
          <button type="button" onClick={clear}>
            {t('sig.clear')}
          </button>
          <button type="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="primary" onClick={confirm} disabled={!hasInk}>
            {t('sig.place')}
          </button>
        </div>
      </div>
    </div>
  )
}
