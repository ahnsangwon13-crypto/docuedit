import { useEffect, useRef, useState } from 'react'
import { useT } from '../lib/i18n'
import { settleDirtyDocuments } from '../lib/unsaved'

interface UpdateHistoryEntry {
  version: string
  date: string
  notes: string[]
}

interface UpdateNotice {
  version: string
  notes: string[]
  history: UpdateHistoryEntry[]
  fast?: boolean
}

interface UpdateDialogProps {
  offer: UpdateNotice
  onLater: () => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`
  return `${(bytes / (1024 * 1024)).toFixed(0)}MB`
}

export function UpdateDialog({ offer, onLater }: UpdateDialogProps) {
  const t = useT()
  const laterRef = useRef<HTMLButtonElement>(null)
  const onLaterRef = useRef(onLater)
  const [installing, setInstalling] = useState(false)
  const [progress, setProgress] = useState<{ received: number; total: number } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    onLaterRef.current = onLater
  })

  useEffect(() => {
    laterRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      event.stopPropagation()
      if (event.key === 'Escape' && !installing) {
        event.preventDefault()
        onLaterRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [installing])

  useEffect(() => {
    if (!installing) return
    return window.api?.onUpdateProgress?.((next) => setProgress(next))
  }, [installing])

  async function install(): Promise<void> {
    if (installing) return
    if (!(await settleDirtyDocuments('update'))) return
    setFailed(false)
    setInstalling(true)
    try {
      const result = await window.api?.installUpdate?.()
      if (!result?.ok) {
        setInstalling(false)
        setFailed(true)
      }
    } catch {
      setInstalling(false)
      setFailed(true)
    }
  }

  const ratio = progress && progress.total > 0 ? Math.min(1, progress.received / progress.total) : null
  const percent = ratio == null ? null : Math.round(ratio * 100)
  const history = offer.history.filter((entry) => entry.version !== offer.version)

  return (
    <div className="modal-backdrop update-backdrop" role="presentation">
      <div
        className="modal update-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-title"
      >
        <h2 id="update-title">{t('update.title')}</h2>
        <p className="update-version">
          {t('update.version', { version: offer.version })}
          {offer.fast ? t('update.fastHint') : ''}
        </p>
        {offer.notes.length > 0 ? (
          <div className="update-section">
            <p className="update-label">{t('update.changes')}</p>
            <ul className="update-notes">
              {offer.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {history.length > 0 ? (
          <div className="update-section update-history">
            <p className="update-label">{t('update.history')}</p>
            <ul className="update-history-list">
              {history.map((entry) => (
                <li key={`${entry.version}-${entry.date}`}>
                  <strong>
                    {entry.version}
                    {entry.date ? ` · ${entry.date}` : ''}
                  </strong>
                  {entry.notes.length > 0 ? <span>{entry.notes.join(' ')}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {installing ? (
          <p className="update-status">
            {offer.fast
              ? percent == null || percent >= 100
                ? t('update.applyingRestart')
                : t('update.downloadingFast', { percent })
              : percent == null
                ? t('update.downloadingInstaller')
                : t('update.downloadingInstallerPct', {
                    percent,
                    size: progress ? ` (${formatBytes(progress.received)})` : ''
                  })}
          </p>
        ) : offer.fast ? (
          <p className="update-status">{t('update.autoApplyLater')}</p>
        ) : null}
        {failed ? <p className="modal-error">{t('update.failed')}</p> : null}
        <div className="modal-actions">
          <button ref={laterRef} type="button" onClick={onLater} disabled={installing}>
            {t('update.later')}
          </button>
          <button type="button" className="primary" onClick={() => void install()} disabled={installing}>
            {installing
              ? offer.fast
                ? t('update.applying')
                : t('update.downloading')
              : offer.fast
                ? t('update.applyNow')
                : t('update.install')}
          </button>
        </div>
      </div>
    </div>
  )
}
