import { useEffect, useRef } from 'react'

export interface RecoveryOffer {
  savedAt: number
  docCount: number
  pageCount: number
  names: string[]
}

interface RecoveryDialogProps {
  offer: RecoveryOffer
  busy: boolean
  onRestore: () => void
  onDiscard: () => void
}

export function RecoveryDialog({ offer, busy, onRestore, onDiscard }: RecoveryDialogProps) {
  const restoreRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    restoreRef.current?.focus()
  }, [])

  const when = new Date(offer.savedAt).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="recovery-title">
        <h2 id="recovery-title">저장하지 않은 작업이 있습니다</h2>
        <p className="recovery-desc">
          지난 실행이 정상 종료되지 않아 자동 저장된 작업({offer.docCount}개 문서, 총 {offer.pageCount}쪽 · {when})이 남아 있습니다.
        </p>
        {offer.names.length > 0 ? (
          <ul className="recovery-list">
            {offer.names.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        ) : null}
        <div className="modal-actions">
          <button type="button" onClick={onDiscard} disabled={busy}>
            지우기
          </button>
          <button ref={restoreRef} type="button" className="primary" onClick={onRestore} disabled={busy}>
            {busy ? '복구하는 중…' : '작업 복구하기'}
          </button>
        </div>
      </div>
    </div>
  )
}
