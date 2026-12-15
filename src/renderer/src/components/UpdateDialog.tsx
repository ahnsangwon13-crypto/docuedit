import { useEffect, useRef, useState } from 'react'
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
        <h2 id="update-title">새로운 업데이트가 있습니다. 업데이트를 진행하시겠습니까?</h2>
        <p className="update-version">
          버전 {offer.version}
          {offer.fast ? ' · 설치 창 없이 바로 적용됩니다' : ''}
        </p>
        {offer.notes.length > 0 ? (
          <div className="update-section">
            <p className="update-label">이번 변경</p>
            <ul className="update-notes">
              {offer.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {history.length > 0 ? (
          <div className="update-section update-history">
            <p className="update-label">업데이트 진행 내역</p>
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
                ? '업데이트를 적용하고 다시 시작하는 중…'
                : `업데이트를 받는 중… ${percent}%`
              : percent == null
                ? '설치 파일을 받는 중…'
                : `설치 파일을 받는 중… ${percent}%${progress ? ` (${formatBytes(progress.received)})` : ''}`}
          </p>
        ) : offer.fast ? (
          <p className="update-status">나중에를 눌러도 다음 실행 시 자동으로 적용됩니다.</p>
        ) : null}
        {failed ? <p className="modal-error">업데이트를 받지 못했습니다. 나중에 다시 실행하면 확인할 수 있습니다.</p> : null}
        <div className="modal-actions">
          <button ref={laterRef} type="button" onClick={onLater} disabled={installing}>
            나중에
          </button>
          <button type="button" className="primary" onClick={() => void install()} disabled={installing}>
            {installing ? (offer.fast ? '적용 중' : '받는 중') : offer.fast ? '지금 적용' : '업데이트'}
          </button>
        </div>
      </div>
    </div>
  )
}
