import { useEffect, useRef } from 'react'
import { useAppInfo } from '../lib/appInfo'
import appIcon from '../assets/icon.svg'
import { Wordmark } from './Wordmark'

interface AboutDialogProps {
  onClose: () => void
}

// Licenses as declared in each package's node_modules/<name>/package.json.
const OPEN_SOURCE: ReadonlyArray<readonly [string, string]> = [
  ['Electron', 'MIT'],
  ['React', 'MIT'],
  ['pdf.js', 'Apache-2.0'],
  ['pdf-lib', 'MIT'],
  ['Tesseract.js', 'Apache-2.0']
]

export function AboutDialog({ onClose }: AboutDialogProps) {
  const info = useAppInfo()
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  const pressedOnBackdrop = useRef(false)

  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()

    function onKeyDown(event: KeyboardEvent): void {
      // Keep page shortcuts (Delete, arrows, Ctrl+S ...) from acting on the document behind the dialog.
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      const buttons = dialog?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
      if (!dialog || !buttons || buttons.length === 0) return
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      const active = document.activeElement
      const wraps = event.shiftKey ? active === first : active === last
      if (wraps || !dialog.contains(active)) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next.focus()
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      opener?.focus()
    }
  }, [])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="modal about-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
      >
        <button
          ref={closeRef}
          type="button"
          className="about-close"
          title="닫기"
          aria-label="닫기"
          onClick={onClose}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        <div className="about-head">
          <img src={appIcon} alt="" width="56" height="56" draggable={false} />
          <div>
            <h2 id="about-title" aria-label={info?.name ?? 'DocuEdit'}>
              <Wordmark />
            </h2>
            <p className="about-version">버전 {info?.version ?? '—'}</p>
          </div>
        </div>
        <dl className="about-list">
          <div>
            <dt>제작자</dt>
            <dd>{info?.author ?? '—'}</dd>
          </div>
          <div>
            <dt>저작권</dt>
            <dd>{info?.copyright ?? '—'}</dd>
          </div>
        </dl>
        <p className="about-note">서류는 인터넷 연결 없이 이 PC에서만 처리됩니다.</p>
        <p className="about-oss">
          <strong>오픈소스 구성요소</strong>
          {OPEN_SOURCE.map(([name, license]) => `${name} (${license})`).join(' · ')}
        </p>
        {info ? (
          <p className="about-runtime">
            Electron {info.electron} · Chromium {info.chrome}
          </p>
        ) : null}
        <div className="modal-actions">
          <button type="button" className="primary" onClick={onClose}>
            확인
          </button>
        </div>
      </div>
    </div>
  )
}
