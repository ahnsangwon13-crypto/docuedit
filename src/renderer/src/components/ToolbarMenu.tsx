import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

export type MenuEntry =
  | {
      key: string
      label: string
      icon?: ReactNode
      shortcut?: string
      title?: string
      danger?: boolean
      checked?: boolean
      disabled?: boolean
      onSelect: () => void
    }
  | { key: string; separator: true }
  | { key: string; heading: string }

interface ToolbarMenuProps {
  anchorRef: RefObject<HTMLElement | null>
  items: MenuEntry[]
  label: string
  align?: 'left' | 'right'
  onClose: () => void
}

function menuButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return []
  return [...root.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)')]
}

/** Dropdown anchored under a toolbar button; fixed-positioned because the toolbar clips overflow. */
export function ToolbarMenu({ anchorRef, items, label, align = 'right', onClose }: ToolbarMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    if (align === 'left') {
      setPos({ top: Math.round(rect.bottom + 4), left: Math.max(4, Math.round(rect.left)) })
    } else {
      setPos({ top: Math.round(rect.bottom + 4), right: Math.max(4, Math.round(window.innerWidth - rect.right)) })
    }
  }, [anchorRef, align])

  useEffect(() => {
    if (pos) menuButtons(menuRef.current)[0]?.focus()
  }, [pos])

  useEffect(() => {
    function close(restoreFocus: boolean): void {
      onCloseRef.current()
      if (restoreFocus) anchorRef.current?.focus()
    }
    function onPointerDown(event: PointerEvent): void {
      const target = event.target as Node | null
      if (target && (menuRef.current?.contains(target) || anchorRef.current?.contains(target))) return
      close(false)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        close(true)
        return
      }
      if (event.key === 'Tab') {
        close(false)
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const buttons = menuButtons(menuRef.current)
      if (buttons.length === 0) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
      let next = 0
      if (event.key === 'End') next = buttons.length - 1
      else if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % buttons.length
      else if (event.key === 'ArrowUp') next = current < 0 ? buttons.length - 1 : (current - 1 + buttons.length) % buttons.length
      buttons[next].focus()
    }
    function onResize(): void {
      close(false)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    window.addEventListener('blur', onResize)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('blur', onResize)
    }
  }, [anchorRef])

  return (
    <div
      ref={menuRef}
      className="pop-menu"
      role="menu"
      aria-label={label}
      style={
        pos
          ? { top: pos.top, ...(pos.left !== undefined ? { left: pos.left } : { right: pos.right }) }
          : { visibility: 'hidden' }
      }
    >
      {items.map((item) => {
        if ('separator' in item) return <div key={item.key} className="pop-menu-sep" role="separator" />
        if ('heading' in item) {
          return (
            <div key={item.key} className="pop-menu-heading" role="presentation">
              {item.heading}
            </div>
          )
        }
        return (
          <button
            key={item.key}
            type="button"
            role="menuitem"
            className={[item.danger ? 'danger' : '', item.checked ? 'checked' : ''].filter(Boolean).join(' ') || undefined}
            title={item.title}
            disabled={item.disabled}
            onClick={() => {
              onCloseRef.current()
              item.onSelect()
            }}
          >
            <span className="pop-menu-icon">{item.icon}</span>
            <span className="pop-menu-label">{item.label}</span>
            {item.checked ? <span className="pop-menu-check" aria-hidden="true">✓</span> : null}
            {item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
          </button>
        )
      })}
    </div>
  )
}
