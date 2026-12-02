import { useEffect, useRef } from 'react'
import { useStore } from '../store'

interface SignatureModalProps {
  onClose: () => void
}

export function SignatureModal({ onClose }: SignatureModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)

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

  function point(event: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>): void {
    const ctx = event.currentTarget.getContext('2d')
    if (!ctx) return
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
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  function confirm(): void {
    const canvas = canvasRef.current
    if (!canvas) return
    useStore.getState().setPendingSignature(canvas.toDataURL('image/png'))
    onClose()
  }

  function loadImage(event: React.ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const ratio = window.devicePixelRatio || 1
      ctx.drawImage(image, 0, 0, canvas.clientWidth, canvas.clientHeight)
      URL.revokeObjectURL(url)
      void ratio
    }
    image.src = url
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal signature-dialog" onClick={(event) => event.stopPropagation()}>
        <h2>서명</h2>
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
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
