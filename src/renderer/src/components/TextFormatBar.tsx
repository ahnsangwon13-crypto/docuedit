import type { CSSProperties } from 'react'
import { MAX_TEXT_FONT, MIN_TEXT_FONT, type TextOverlay } from '../types'
import { useStore } from '../store'
import { useKoreanFonts } from '../lib/fonts'
import { rememberFontFamily } from '../lib/textMetrics'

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
  style
}: {
  overlay: TextOverlay
  below?: boolean
  style?: CSSProperties
}) {
  const page = useStore((s) => s.pages.find((item) => item.id === s.selectedId))
  const fonts = useKoreanFonts()
  if (!page) return null

  return (
    <div
      className={`overlay-toolbar${below ? ' below' : ''}`}
      style={style}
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
