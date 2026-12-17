import type { CSSProperties } from 'react'
import { MAX_TEXT_FONT, MIN_TEXT_FONT, type TextOverlay } from '../types'
import { useStore } from '../store'
import { useKoreanFonts } from '../lib/fonts'
import { rememberFontFamily } from '../lib/textMetrics'
import { IconAlignCenter, IconAlignLeft, IconAlignRight } from './icons'

const ALIGN_OPTIONS = [
  { value: 'left', label: '왼쪽 정렬', Icon: IconAlignLeft },
  { value: 'center', label: '가운데 정렬', Icon: IconAlignCenter },
  { value: 'right', label: '오른쪽 정렬', Icon: IconAlignRight }
] as const

const TEXT_COLORS = [
  { value: '#111827', label: '검정' },
  { value: '#1d4ed8', label: '파랑' },
  { value: '#dc2626', label: '빨강' },
  { value: '#15803d', label: '초록' }
] as const

function patchSelectedText(partial: Partial<TextOverlay>): void {
  const state = useStore.getState()
  const page = state.pages.find((item) => item.id === state.selectedId)
  if (!page) return
  const overlay = page.overlays.find((item) => item.id === state.selectedOverlayId)
  if (!overlay || overlay.type !== 'text') return
  const next: TextOverlay = { ...overlay, ...partial }
  if (partial.fontSize !== undefined) {
    next.height = Math.max(next.height, next.fontSize * 1.35 + 8)
  }
  state.updateOverlay(page.id, next)
}

function clampFontSize(value: number): number {
  return Math.min(MAX_TEXT_FONT, Math.max(MIN_TEXT_FONT, Math.round(value)))
}

export function OverlayTextToolbar({
  overlay,
  below,
  docked,
  style
}: {
  overlay: TextOverlay
  below?: boolean
  docked?: boolean
  style?: CSSProperties
}) {
  const page = useStore((s) => s.pages.find((item) => item.id === s.selectedId))
  const fonts = useKoreanFonts()
  if (!page) return null
  const align = overlay.align ?? 'left'
  const className = docked ? 'overlay-toolbar docked' : `overlay-toolbar${below ? ' below' : ''}`

  return (
    <div
      className={className}
      style={docked ? undefined : style}
      role="toolbar"
      aria-label="텍스트 서식"
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <select
        aria-label="글꼴"
        value={overlay.fontFamily}
        onChange={(event) => {
          rememberFontFamily(event.target.value)
          patchSelectedText({ fontFamily: event.target.value })
        }}
      >
        {(fonts.some((font) => font.value === overlay.fontFamily)
          ? fonts
          : [{ value: overlay.fontFamily, label: overlay.fontFamily }, ...fonts]
        ).map((font) => (
          <option key={font.value} value={font.value}>
            {font.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        title="글자 작게"
        aria-label="글자 작게"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ fontSize: clampFontSize(overlay.fontSize - 2) })}
      >
        −
      </button>
      <input
        className="size-input"
        type="number"
        min={MIN_TEXT_FONT}
        max={MAX_TEXT_FONT}
        aria-label="글자 크기"
        value={overlay.fontSize}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (!Number.isFinite(next)) return
          patchSelectedText({ fontSize: clampFontSize(next) })
        }}
      />
      <button
        type="button"
        title="글자 크게"
        aria-label="글자 크게"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ fontSize: clampFontSize(overlay.fontSize + 2) })}
      >
        +
      </button>
      <button
        type="button"
        className={overlay.bold ? 'active' : ''}
        title="굵게"
        aria-label="굵게"
        aria-pressed={overlay.bold}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ bold: !overlay.bold })}
      >
        B
      </button>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <div className="color-swatches" role="group" aria-label="글자 색">
        {TEXT_COLORS.map((swatch) => (
          <button
            key={swatch.value}
            type="button"
            className={`color-dot${overlay.color.toLowerCase() === swatch.value ? ' active' : ''}`}
            style={{ background: swatch.value }}
            title={`글자 색: ${swatch.label}`}
            aria-label={`글자 색 ${swatch.label}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => patchSelectedText({ color: swatch.value })}
          />
        ))}
        <input
          type="color"
          className="color-picker"
          aria-label="직접 색상 선택"
          title="다른 글자 색 선택"
          value={/^#[0-9a-f]{6}$/i.test(overlay.color) ? overlay.color : '#111827'}
          onChange={(event) => patchSelectedText({ color: event.target.value })}
        />
      </div>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <button
        type="button"
        className={overlay.fillBg ? 'active' : ''}
        title="글상자 배경 흰색 채우기"
        aria-pressed={overlay.fillBg}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ fillBg: !overlay.fillBg })}
      >
        배경
      </button>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <div className="align-group" role="group" aria-label="정렬">
        {ALIGN_OPTIONS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            className={`align-btn${align === value ? ' active' : ''}`}
            title={label}
            aria-label={label}
            aria-pressed={align === value}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => patchSelectedText({ align: value })}
          >
            <Icon />
          </button>
        ))}
      </div>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <button
        type="button"
        className="danger"
        title="텍스트 상자 삭제"
        aria-label="텍스트 상자 삭제"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => useStore.getState().removeOverlay(page.id, overlay.id)}
      >
        삭제
      </button>
    </div>
  )
}
