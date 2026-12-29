import { useState, type CSSProperties } from 'react'
import { hexToHsl, hslToHex, isPale, PALETTE, parseHex, type Hsl } from './colors'
import type { Item } from './items'
import { Sheet } from './Sheets'
import { useApp } from './store'

const isPreset = (color: string): boolean => PALETTE.some(([, preset]) => preset === color)

/**
 * Ready-made colours, or any colour with three sliders or a colour code. Built in because the phone's
 * own colour dialog differs between browsers and the Android app.
 */
export function ColorPicker({ value, onChange, onPreset = onChange }: { value: string; onChange: (color: string) => void; onPreset?: (color: string) => void }) {
  const [custom, setCustom] = useState(false)
  // Kept apart from the colour itself: grey has no hue, so the slider would jump otherwise.
  const [hsl, setHsl] = useState<Hsl>(() => hexToHsl(value))
  const [code, setCode] = useState(value)

  const use = (next: Hsl): void => {
    const color = hslToHex(next)
    setHsl(next)
    setCode(color)
    onChange(color)
  }
  const open = (): void => {
    // The keyboard would cover the sliders.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setCustom(true)
    const now = hexToHsl(value)
    // From black, grey or white the colour slider would seem to do nothing.
    if (isPreset(value) && (now[1] < 15 || now[2] < 20 || now[2] > 90)) use([190, 80, 40])
    else {
      setHsl(now)
      setCode(value)
    }
  }

  if (!custom) {
    return (
      <div className="palette" role="group" aria-label="색">
        {PALETTE.map(([name, color]) => (
          <button key={color} type="button" aria-label={name} aria-pressed={value === color} onPointerDown={(event) => event.preventDefault()} onClick={() => onPreset(color)}>
            <i style={{ background: color }} />
          </button>
        ))}
        <button type="button" aria-label="다른 색 직접 고르기" aria-pressed={!isPreset(value)} onClick={open}>
          <i className="any">{isPreset(value) ? null : <b style={{ background: value }} />}</i>
        </button>
      </div>
    )
  }

  const [h, s, l] = hsl
  const slider = (label: string, at: 0 | 1 | 2, max: number, track: string): React.ReactNode => (
    <label className="slider">
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={max}
        value={hsl[at]}
        aria-label={label}
        style={{ '--track': track } as CSSProperties}
        onChange={(event) => {
          const next: Hsl = [...hsl]
          next[at] = Number(event.target.value)
          use(next)
        }}
      />
    </label>
  )
  return (
    <div className="custom-color" role="group" aria-label="다른 색 직접 고르기">
      <div className="custom-head">
        <i style={{ background: value }} />
        <input
          type="text"
          value={code}
          maxLength={7}
          aria-label="색 코드"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(event) => {
            setCode(event.target.value)
            const color = parseHex(event.target.value)
            if (!color) return
            setHsl(hexToHsl(color))
            onChange(color)
          }}
          onBlur={() => setCode(value)}
        />
        <button type="button" className="text-button" onClick={() => setCustom(false)}>
          색 목록
        </button>
      </div>
      {slider('색상', 0, 359, 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)')}
      {slider('선명도', 1, 100, `linear-gradient(to right, hsl(${h} 0% ${l}%), hsl(${h} 100% ${l}%))`)}
      {slider('밝기', 2, 100, `linear-gradient(to right, #000, hsl(${h} ${s}% 50%), #fff)`)}
    </div>
  )
}

export function PaleHint({ color }: { color: string }) {
  return isPale(color) ? <p className="hint">흰 종이에서는 잘 보이지 않는 색입니다.</p> : null
}

/** Changes the colour of something already on the page, as a single step that undo takes back. */
export function ColorSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const setItemColor = useApp((s) => s.setItemColor)
  const [color, setColor] = useState(item.color ?? PALETTE[0][1])
  const apply = (next: string): void => {
    void setItemColor(item.id, next)
    onClose()
  }
  return (
    <Sheet title={item.type === 'text' ? '텍스트 색' : '서명 색'} onClose={onClose}>
      <ColorPicker value={color} onChange={setColor} onPreset={apply} />
      <PaleHint color={color} />
      {isPreset(color) ? null : (
        <button type="button" className="primary" onClick={() => apply(color)}>
          이 색으로 바꾸기
        </button>
      )}
    </Sheet>
  )
}
