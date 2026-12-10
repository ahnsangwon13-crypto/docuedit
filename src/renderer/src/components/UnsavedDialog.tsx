import { useEffect, useRef, useSyncExternalStore } from 'react'
import { answerUnsaved, getUnsavedPrompt, subscribeUnsaved } from '../lib/unsaved'

export function UnsavedDialog() {
  const prompt = useSyncExternalStore(subscribeUnsaved, getUnsavedPrompt, getUnsavedPrompt)
  const saveRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!prompt) return
    saveRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      answerUnsaved('cancel')
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [prompt])

  if (!prompt) return null

  const count = prompt.names.length
  const message =
    prompt.kind === 'tab'
      ? '이 문서에 저장하지 않은 변경 내용이 있습니다. 닫기 전에 저장할까요?'
      : prompt.kind === 'update'
        ? `저장하지 않은 문서가 ${count}개 있습니다. 업데이트하면 앱이 닫힙니다. 먼저 저장할까요?`
        : `저장하지 않은 문서가 ${count}개 있습니다. 닫기 전에 저장할까요?`

  return (
    <div className="modal-backdrop unsaved-backdrop" onClick={() => answerUnsaved('cancel')}>
      <div
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="unsaved-title">저장하지 않은 변경 내용</h2>
        {prompt.kind === 'tab' ? (
          <p className="modal-file">{prompt.names[0]}</p>
        ) : (
          <ul className="unsaved-list">
            {prompt.names.map((name, index) => (
              <li key={`${name}-${index}`}>{name}</li>
            ))}
          </ul>
        )}
        <p className="modal-hint">{message}</p>
        <div className="modal-actions">
          <button type="button" onClick={() => answerUnsaved('cancel')}>
            취소
          </button>
          <button type="button" className="danger" onClick={() => answerUnsaved('discard')}>
            저장 안 함
          </button>
          <button ref={saveRef} type="button" className="primary" onClick={() => answerUnsaved('save')}>
            저장
          </button>
        </div>
      </div>
    </div>
  )
}
