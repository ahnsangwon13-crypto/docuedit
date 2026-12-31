import { useEffect, useSyncExternalStore } from 'react'
import { useT } from '../lib/i18n'
import {
  getPasswordUnlockPromptState,
  resolvePasswordUnlockPrompt,
  subscribePasswordUnlockPrompt
} from '../lib/passwordUnlockPrompt'

export function PasswordSaveModal() {
  const t = useT()
  const prompt = useSyncExternalStore(
    subscribePasswordUnlockPrompt,
    getPasswordUnlockPromptState,
    getPasswordUnlockPromptState
  )

  useEffect(() => {
    if (!prompt) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      resolvePasswordUnlockPrompt(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [prompt])

  if (!prompt) return null

  return (
    <div
      className="modal-backdrop password-backdrop"
      onClick={() => resolvePasswordUnlockPrompt(null)}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-save-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="pw-save-title">{t('passwordSave.title')}</h2>
        {prompt.fileName ? <p className="modal-file">{prompt.fileName}</p> : null}
        <p className="modal-hint">{t('passwordSave.hint')}</p>
        <div className="modal-actions">
          <button type="button" onClick={() => resolvePasswordUnlockPrompt(null)}>
            {t('common.cancel')}
          </button>
          <button type="button" onClick={() => resolvePasswordUnlockPrompt('keep')}>
            {t('passwordSave.keep')}
          </button>
          <button
            type="button"
            className="primary"
            autoFocus
            onClick={() => resolvePasswordUnlockPrompt('remove')}
          >
            {t('passwordSave.remove')}
          </button>
        </div>
      </div>
    </div>
  )
}
