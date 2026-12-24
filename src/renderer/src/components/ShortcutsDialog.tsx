import { useEffect, useRef } from 'react'
import { useT } from '../lib/i18n'
import { IconClose } from './icons'

interface ShortcutsDialogProps {
  onClose: () => void
}

interface ShortcutItem {
  key?: string
  keyI18n?: string
  descKey: string
}

interface ShortcutGroup {
  titleKey: string
  items: ShortcutItem[]
}

const GROUPS: ShortcutGroup[] = [
  {
    titleKey: 'shortcuts.groupTools',
    items: [
      { key: 'V', descKey: 'shortcuts.toolSelect' },
      { keyI18n: 'shortcuts.keyTripleClick', descKey: 'shortcuts.toolTripleClick' },
      { key: 'T', descKey: 'shortcuts.toolText' },
      { key: 'E', descKey: 'shortcuts.toolEdit' },
      { key: 'M', descKey: 'shortcuts.toolMask' },
      { key: 'C', descKey: 'shortcuts.toolCrop' },
      { key: 'I', descKey: 'shortcuts.toolImage' },
      { key: 'G', descKey: 'shortcuts.toolSign' }
    ]
  },
  {
    titleKey: 'shortcuts.groupFileEdit',
    items: [
      { key: 'O', descKey: 'shortcuts.fileOpen' },
      { key: 'Ctrl + S / Ctrl + Shift + S', descKey: 'shortcuts.fileSave' },
      { key: 'Ctrl + P', descKey: 'shortcuts.filePrint' },
      { key: 'Ctrl + Z / Z', descKey: 'shortcuts.editUndo' },
      { key: 'Ctrl + Y / Ctrl + Shift + Z', descKey: 'shortcuts.editRedo' },
      { key: 'Ctrl + C / Ctrl + V', descKey: 'shortcuts.editCopyPaste' },
      { keyI18n: 'shortcuts.keyArrows', descKey: 'shortcuts.editNudge' },
      { key: 'Ctrl + F', descKey: 'shortcuts.editFind' },
      { key: 'Ctrl + Shift + C', descKey: 'shortcuts.editCopyAll' }
    ]
  },
  {
    titleKey: 'shortcuts.groupViewNav',
    items: [
      { keyI18n: 'shortcuts.keyZoom', descKey: 'shortcuts.viewZoom' },
      { keyI18n: 'shortcuts.keyPan', descKey: 'shortcuts.viewPan' },
      { keyI18n: 'shortcuts.keyPages', descKey: 'shortcuts.viewPages' },
      { key: 'Ctrl + B', descKey: 'shortcuts.viewSidebar' },
      { key: 'Ctrl + W', descKey: 'shortcuts.viewClose' },
      { key: 'Ctrl + Tab', descKey: 'shortcuts.viewSwitchTab' },
      { key: 'F1 / ?', descKey: 'shortcuts.viewShortcuts' },
      { key: 'Esc', descKey: 'shortcuts.viewEsc' }
    ]
  }
]

export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  const t = useT()
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="shortcuts-title">{t('shortcuts.dialogTitle')}</h2>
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
        <div className="shortcuts-groups">
          {GROUPS.map((group) => (
            <div key={group.titleKey} className="shortcuts-group">
              <h3>{t(group.titleKey)}</h3>
              <dl>
                {group.items.map((item) => {
                  const keyLabel = item.keyI18n ? t(item.keyI18n) : (item.key ?? '')
                  return (
                    <div key={item.descKey} className="shortcut-row">
                      <dt>
                        <kbd>{keyLabel}</kbd>
                      </dt>
                      <dd>{t(item.descKey)}</dd>
                    </div>
                  )
                })}
              </dl>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button ref={closeRef} type="button" className="primary" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
