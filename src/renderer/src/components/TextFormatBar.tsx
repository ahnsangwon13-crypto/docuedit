import type { CSSProperties } from 'react'
import { MAX_TEXT_FONT, MIN_TEXT_FONT, type TextOverlay } from '../types'
import { useStore } from '../store'
import { useKoreanFonts } from '../lib/fonts'
import { useT } from '../lib/i18n'
import { rememberFontFamily } from '../lib/textMetrics'
import { IconAlignCenter, IconAlignLeft, IconAlignRight } from './icons'

const ALIGN_OPTIONS = [
  { value: 'left', labelKey: 'textFmt.alignLeft', Icon: IconAlignLeft },
  { value: 'center', labelKey: 'textFmt.alignCenter', Icon: IconAlignCenter },
  { value: 'right', labelKey: 'textFmt.alignRight', Icon: IconAlignRight }
] as const

const TEXT_COLORS = [
  { value: '#111827', labelKey: 'color.black' },
  { value: '#1d4ed8', labelKey: 'color.blue' },
  { value: '#dc2626', labelKey: 'color.red' },
  { value: '#15803d', labelKey: 'color.green' }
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
  const t = useT()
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
      aria-label={t('textFmt.toolbar')}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <select
        aria-label={t('textFmt.font')}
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
        title={t('textFmt.sizeDec')}
        aria-label={t('textFmt.sizeDec')}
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
        aria-label={t('textFmt.size')}
        value={overlay.fontSize}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (!Number.isFinite(next)) return
          patchSelectedText({ fontSize: clampFontSize(next) })
        }}
      />
      <button
        type="button"
        title={t('textFmt.sizeInc')}
        aria-label={t('textFmt.sizeInc')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ fontSize: clampFontSize(overlay.fontSize + 2) })}
      >
        +
      </button>
      <button
        type="button"
        className={overlay.bold ? 'active' : ''}
        title={t('textFmt.bold')}
        aria-label={t('textFmt.bold')}
        aria-pressed={overlay.bold}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ bold: !overlay.bold })}
      >
        B
      </button>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <div className="color-swatches" role="group" aria-label={t('textFmt.color')}>
        {TEXT_COLORS.map((swatch) => {
          const colorLabel = t(swatch.labelKey)
          return (
            <button
              key={swatch.value}
              type="button"
              className={`color-dot${overlay.color.toLowerCase() === swatch.value ? ' active' : ''}`}
              style={{ background: swatch.value }}
              title={t('textFmt.colorTitle', { color: colorLabel })}
              aria-label={t('textFmt.colorAria', { color: colorLabel })}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => patchSelectedText({ color: swatch.value })}
            />
          )
        })}
        <input
          type="color"
          className="color-picker"
          aria-label={t('textFmt.customColorAria')}
          title={t('textFmt.customColorTitle')}
          value={/^#[0-9a-f]{6}$/i.test(overlay.color) ? overlay.color : '#111827'}
          onChange={(event) => patchSelectedText({ color: event.target.value })}
        />
      </div>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <button
        type="button"
        className={overlay.fillBg ? 'active' : ''}
        title={t('textFmt.fillBgTitle')}
        aria-pressed={overlay.fillBg}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => patchSelectedText({ fillBg: !overlay.fillBg })}
      >
        {t('textFmt.fillBg')}
      </button>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <div className="align-group" role="group" aria-label={t('textFmt.align')}>
        {ALIGN_OPTIONS.map(({ value, labelKey, Icon }) => {
          const label = t(labelKey)
          return (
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
          )
        })}
      </div>
      <span className="overlay-tb-sep" aria-hidden="true" />
      <button
        type="button"
        className="danger"
        title={t('textFmt.deleteBox')}
        aria-label={t('textFmt.deleteBox')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => useStore.getState().removeOverlay(page.id, overlay.id)}
      >
        {t('common.delete')}
      </button>
    </div>
  )
}
