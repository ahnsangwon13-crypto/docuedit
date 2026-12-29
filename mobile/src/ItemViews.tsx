import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { fontStack, TEXT_PAD_X } from '../../src/renderer/src/lib/textMetrics'
import type { PageItem } from '../../src/renderer/src/types'
import { ColorPicker, PaleHint } from './ColorPicker'
import { isPale, lastColor, recolour, rememberColor } from './colors'
import { drawPen, keepSignature, penToSignature, savedSignature, scaleItem, textLines, type Item, type Pen } from './items'
import { Sheet } from './Sheets'
import { useApp } from './store'

/** Fills the box it is put in, with the same fonts, lines and baselines as the saved PDF. */
export function ItemShape({ item, page }: { item: Item; page: PageItem }) {
  if (item.type === 'signature') return <img src={item.dataUrl} alt="서명" draggable={false} />
  return (
    <svg viewBox={`0 0 ${item.width} ${item.height}`} role="img" aria-label={item.text}>
      {textLines(item, page).map((line, i) => (
        <text key={i} x={TEXT_PAD_X} y={line.y} fill={item.color} style={{ fontFamily: fontStack(item.fontFamily), fontSize: item.fontSize, whiteSpace: 'pre' }}>
          {line.text}
        </text>
      ))}
    </svg>
  )
}

/** Replaces the toolbar while text or a signature is selected. Same height, so the page does not jump. */
export function ItemBar({ item, page, onEdit, onColor }: { item: Item; page: PageItem; onEdit: () => void; onColor: () => void }) {
  const { updateItem, removeOverlay, select } = useApp()
  const text = item.type === 'text'
  return (
    <nav className="tools item-bar" aria-label={text ? '텍스트 편집' : '서명 편집'}>
      {text ? (
        <button type="button" onClick={onEdit}>
          고치기
        </button>
      ) : null}
      <button type="button" onClick={() => updateItem(scaleItem(item, 1 / 1.15, page))}>
        작게
      </button>
      <button type="button" onClick={() => updateItem(scaleItem(item, 1.15, page))}>
        크게
      </button>
      <button type="button" onClick={onColor}>
        색
      </button>
      <button type="button" className="remove" onClick={() => removeOverlay(item.id)}>
        삭제
      </button>
      <button type="button" className="done" onClick={() => select(null)}>
        완료
      </button>
    </nav>
  )
}

/** Sits at the top of the screen, where no phone's keyboard can cover it. */
export function TextSheet({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const { addText, editText, textColor } = useApp()
  const editing = item?.type === 'text' ? item : null
  const [text, setText] = useState(editing?.text ?? '')
  const [color, setColor] = useState(editing?.color ?? textColor)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = box.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [])
  const done = (): void => {
    if (editing) editText(editing.id, text, color)
    else addText(text, color)
    onClose()
  }
  return (
    <Sheet title={editing ? '텍스트 고치기' : '텍스트 입력'} onClose={onClose} place="top">
      <textarea ref={box} className="text-box" rows={3} maxLength={2000} value={text} placeholder="내용을 입력하세요" aria-label="내용" style={{ color, background: isPale(color) ? '#6b7684' : undefined }} onChange={(event) => setText(event.target.value)} />
      <ColorPicker value={color} onChange={setColor} />
      <PaleHint color={color} />
      <button type="button" className="primary" disabled={!editing && !text.trim()} onClick={done}>
        {editing ? '고치기 완료' : '페이지에 넣기'}
      </button>
    </Sheet>
  )
}

const PEN_WIDTH = 3.4

export function SignSheet({ onClose }: { onClose: () => void }) {
  const { addSignature, setToast } = useApp()
  const [kept, setKept] = useState(savedSignature)
  const [keep, setKeep] = useState(Boolean(kept))
  const [color, setColor] = useState(() => lastColor('sign'))
  /** The kept signature in a newly chosen colour; until one is chosen it is shown as it was kept. */
  const [shown, setShown] = useState(kept)
  const recent = useRef(0)
  const choose = (next: string): void => {
    setColor(next)
    if (!kept) return
    const turn = (recent.current += 1)
    void recolour(kept.dataUrl, next).then(
      (dataUrl) => turn === recent.current && setShown({ ...kept, dataUrl, color: next }),
      () => undefined
    )
  }
  const [pen, setPen] = useState<Pen>([])
  const pad = useRef<HTMLCanvasElement>(null)
  const finger = useRef<number | null>(null)

  useEffect(() => {
    const el = pad.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const ratio = window.devicePixelRatio || 1
    const w = Math.round(el.clientWidth * ratio)
    const h = Math.round(el.clientHeight * ratio)
    if (el.width !== w || el.height !== h) Object.assign(el, { width: w, height: h })
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, el.clientWidth, el.clientHeight)
    drawPen(ctx, pen, PEN_WIDTH, color)
  }, [pen, color])

  useEffect(() => {
    // Otherwise the browser takes a quick stroke for a fling and swallows the tap that follows it.
    const el = pad.current
    const still = (event: TouchEvent): void => event.preventDefault()
    el?.addEventListener('touchmove', still, { passive: false })
    return () => el?.removeEventListener('touchmove', still)
  }, [])

  const at = (event: { clientX: number; clientY: number }): [number, number] => {
    const rect = pad.current!.getBoundingClientRect()
    return [Math.max(0, Math.min(rect.width, event.clientX - rect.left)), Math.max(0, Math.min(rect.height, event.clientY - rect.top))]
  }
  const down = (event: PointerEvent): void => {
    if (finger.current !== null) return
    finger.current = event.pointerId
    pad.current?.setPointerCapture(event.pointerId)
    const point = at(event)
    setPen((now) => [...now, { points: [point] }])
  }
  const move = (event: PointerEvent): void => {
    if (finger.current !== event.pointerId) return
    const steps = event.nativeEvent.getCoalescedEvents?.() ?? []
    const added = (steps.length ? steps : [event.nativeEvent]).map(at)
    setPen((now) => [...now.slice(0, -1), { points: [...now[now.length - 1].points, ...added] }])
  }
  const up = (event: PointerEvent): void => {
    if (finger.current === event.pointerId) finger.current = null
  }

  const done = (): void => {
    const signature = penToSignature(pen, PEN_WIDTH, color)
    if (keep && !keepSignature(signature)) setToast('서명을 휴대폰에 보관하지 못했습니다. 이번 서류에는 넣었습니다.')
    rememberColor('sign', color)
    addSignature(signature)
    onClose()
  }

  return (
    <Sheet title="서명하기" onClose={onClose} place="steady">
      {kept && shown ? (
        <div className={isPale(shown.color ?? '#111827') ? 'kept dark' : 'kept'}>
          <button
            type="button"
            aria-label="보관한 서명 넣기"
            onClick={() => {
              if (shown !== kept) {
                keepSignature(shown)
                rememberColor('sign', color)
              }
              addSignature(shown)
              onClose()
            }}
          >
            <img src={shown.dataUrl} alt="" draggable={false} />
            <span>이 서명 넣기</span>
          </button>
          <button
            type="button"
            className="text-button"
            aria-label="보관한 서명 지우기"
            onClick={() => {
              keepSignature(null)
              setKept(null)
              setKeep(false)
            }}
          >
            지우기
          </button>
        </div>
      ) : null}
      <div className={isPale(color) ? 'pad dark' : 'pad'}>
        <canvas ref={pad} aria-label="서명 그리는 곳" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {pen.length ? (
          <button type="button" className="text-button" onClick={() => setPen([])}>
            다시 쓰기
          </button>
        ) : (
          <p>여기에 손가락으로 서명하세요</p>
        )}
      </div>
      <ColorPicker value={color} onChange={choose} />
      <PaleHint color={color} />
      <label className="check">
        <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
        다음에도 쓰도록 이 휴대폰에 보관
      </label>
      <button type="button" className="primary" disabled={!pen.length} onClick={done}>
        페이지에 넣기
      </button>
    </Sheet>
  )
}
