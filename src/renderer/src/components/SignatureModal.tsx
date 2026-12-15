import { useEffect, useRef, useState } from 'react'
import {
  deleteSavedStamp,
  loadSavedStamps,
  removeWhiteBackground,
  saveStamp,
  shrinkStampDataUrl,
  type SavedStamp
} from '../lib/stampStore'
import { useStore } from '../store'

interface SignatureModalProps {
  onClose: () => void
}

export function SignatureModal({ onClose }: SignatureModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const loadedImageRef = useRef<HTMLImageElement | null>(null)
  const [stamps, setStamps] = useState<SavedStamp[]>(() => loadSavedStamps())
  const [transparentBg, setTransparentBg] = useState(true)
  const [hasLoadedImage, setHasLoadedImage] = useState(false)
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [vaultError, setVaultError] = useState<string | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = window.devicePixelRatio || 1
    canvas.width = canvas.clientWidth * ratio
    canvas.height = canvas.clientHeight * ratio
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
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
    ctx.beginPath()
    ctx.moveTo(x, y)
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>): void {
    if (!drawing.current) return
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
    const { x, y } = point(event)
    ctx.lineTo(x, y)
    ctx.stroke()
  }

  function onPointerUp(): void {
    drawing.current = false
  }

  function clear(): void {
    loadedImageRef.current = null
    setHasLoadedImage(false)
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
    const dataUrl = exportCanvasDataUrl()
    if (!dataUrl) return
    useStore.getState().setPendingSignature(dataUrl)
    onClose()
  }

  async function saveToVault(): Promise<void> {
    if (saving) return
    const rawDataUrl = exportCanvasDataUrl()
    if (!rawDataUrl) return
    setSaving(true)
    try {
      const dataUrl = await shrinkStampDataUrl(rawDataUrl, 600)
      const result = saveStamp(dataUrl, label)
      setStamps(result.stamps)
      if (result.saved) {
        setVaultError(null)
        setLabel('')
        useStore.getState().setToast('서명·도장을 보관함에 저장했습니다.')
      } else {
        const message =
          result.reason ??
          '서명 보관함 용량이 가득 찼습니다. 사용하지 않는 서명을 삭제한 뒤 다시 저장해 주세요.'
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
    if (!file) return
    setVaultError(null)
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      loadedImageRef.current = image
      setHasLoadedImage(true)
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
      <div className="modal signature-dialog" onClick={(event) => event.stopPropagation()}>
        <h2>서명 · 도장</h2>
        {stamps.length > 0 ? (
          <div className="stamp-vault">
            <p className="stamp-vault-label">저장된 서명 · 도장 (클릭해 바로 붙이기)</p>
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
                    title="보관함에서 삭제"
                    aria-label={`${stamp.label} 삭제`}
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
        <canvas
          ref={canvasRef}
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
            도장·서명 이미지의 흰 배경 투명하게
          </label>
          <div className="signature-save-row">
            <input
              type="text"
              className="signature-name-input"
              placeholder="이름 (예: 회사직인)"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
            <button type="button" onClick={() => void saveToVault()} disabled={saving}>
              보관함에 저장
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
            이미지 열기
            <input type="file" accept="image/png,image/jpeg" onChange={loadImage} />
          </label>
          <button type="button" onClick={clear}>
            지우기
          </button>
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="button" className="primary" onClick={confirm}>
            페이지에 붙이기
          </button>
        </div>
      </div>
    </div>
  )
}
