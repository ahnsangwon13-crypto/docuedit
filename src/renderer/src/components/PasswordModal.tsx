import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useT } from '../lib/i18n'
import {
  cancelPdfPassword,
  getPasswordPromptState,
  submitPdfPassword,
  subscribePasswordPrompt
} from '../lib/passwordPrompt'

export function PasswordModal() {
  const t = useT()
  const prompt = useSyncExternalStore(
    subscribePasswordPrompt,
    getPasswordPromptState,
    getPasswordPromptState
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    setValue('')
    setChecking(false)
    if (!prompt) return
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [prompt])

  useEffect(() => {
    if (!prompt) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancelPdfPassword()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [prompt])

  if (!prompt) return null

  function confirm(): void {
    if (!value || checking) return
    setChecking(true)
    submitPdfPassword(value)
  }

  return (
    <div className="modal-backdrop password-backdrop" onClick={() => cancelPdfPassword()}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <h2>{t('password.title')}</h2>
        <p className="modal-file">{prompt.fileName}</p>
        <p className="modal-hint">{t('password.hint')}</p>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            confirm()
          }}
        >
          <input
            ref={inputRef}
            type="password"
            className="modal-password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t('password.placeholder')}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={checking}
          />
          {prompt.incorrect ? (
            <p className="modal-error">{t('password.incorrect')}</p>
          ) : null}
          <div className="modal-actions">
            <button type="button" onClick={() => cancelPdfPassword()}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="primary" disabled={!value || checking}>
              {t('common.confirm')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
