import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useT } from '../lib/i18n'
import { answerUnsaved, getUnsavedPrompt, subscribeUnsaved } from '../lib/unsaved'

export function UnsavedDialog() {
  const t = useT()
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
      ? t('unsaved.msgTab')
      : prompt.kind === 'update'
        ? t('unsaved.msgUpdate', { count })
        : t('unsaved.msgApp', { count })

  return (
    <div className="modal-backdrop unsaved-backdrop" onClick={() => answerUnsaved('cancel')}>
      <div
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="unsaved-title">{t('unsaved.title')}</h2>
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
            {t('common.cancel')}
          </button>
          <button type="button" className="danger" onClick={() => answerUnsaved('discard')}>
            {t('unsaved.discard')}
          </button>
          <button ref={saveRef} type="button" className="primary" onClick={() => answerUnsaved('save')}>
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  )
}
