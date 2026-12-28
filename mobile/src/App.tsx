import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PageView } from './PageView'
import { AutoMaskSheet, PagesSheet, PasswordSheet, SaveSheet, Sheet } from './Sheets'
import { useApp } from './store'

/** Brush widths in page units; the thinnest still covers one line of ordinary text. */
const BRUSHES: [string, number][] = [
  ['얇게', 26],
  ['보통', 42],
  ['굵게', 84]
]

type Open = 'auto' | 'pages' | 'save' | 'leave' | null

const icon = (d: string): ReactNode => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const ICONS = {
  add: icon('M12 5v14M5 12h14'),
  mask: icon('M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 10h10v4H7z'),
  rotate: icon('M20 11a8 8 0 1 0-2.3 6M20 5v6h-6'),
  pages: icon('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
  undo: icon('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'),
  back: icon('m15 5-7 7 7 7')
}

export default function App() {
  const { pages, index, busy, toast, history, openFiles, rotate, undo, reset, setToast } = useApp()
  const [open, setOpen] = useState<Open>(null)
  const [masking, setMasking] = useState(false)
  const [brush, setBrush] = useState(BRUSHES[1][1])
  const filePicker = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const close = useCallback(() => setOpen(null), [])
  const page = pages[index]

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast, setToast])

  useEffect(() => {
    if (!pages.length) {
      setMasking(false)
      return
    }
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pages.length])

  const picked = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])]
    event.target.value = ''
    void openFiles(files)
  }

  return (
    <>
      <input ref={filePicker} data-testid="files" type="file" hidden multiple accept="application/pdf,image/*" onChange={picked} />
      <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={picked} />

      {page ? (
        <div className="editor">
          <header className="top">
            <button type="button" className="icon-button" onClick={() => setOpen('leave')} aria-label="처음으로">
              {ICONS.back}
            </button>
            <span className="count">
              {index + 1} / {pages.length}
            </span>
            <button type="button" className="icon-button" onClick={undo} disabled={!history.length} aria-label="되돌리기">
              {ICONS.undo}
            </button>
            <button type="button" className="save" onClick={() => setOpen('save')}>
              저장
            </button>
          </header>

          <PageView page={page} masking={masking} brush={brush} />

          {masking ? (
            <div className="mask-bar">
              <p>손가락으로 문질러 칠하세요. 두 손가락으로 확대합니다.</p>
              <div className="brushes" role="group" aria-label="붓 굵기">
                {BRUSHES.map(([label, size]) => (
                  <button key={size} type="button" className="brush" aria-pressed={brush === size} onClick={() => setBrush(size)}>
                    <i style={{ height: 4 + size / 7 }} />
                    {label}
                  </button>
                ))}
              </div>
              <div className="mask-actions">
                <button type="button" className="secondary" onClick={() => setOpen('auto')}>
                  자동으로 찾기
                </button>
                <button type="button" className="primary" onClick={() => setMasking(false)}>
                  완료
                </button>
              </div>
            </div>
          ) : (
            <nav className="tools" aria-label="편집">
              <button type="button" onClick={() => filePicker.current?.click()}>
                {ICONS.add}
                추가
              </button>
              <button type="button" onClick={() => setMasking(true)}>
                {ICONS.mask}
                가리기
              </button>
              <button type="button" onClick={() => void rotate()}>
                {ICONS.rotate}
                회전
              </button>
              <button type="button" onClick={() => setOpen('pages')}>
                {ICONS.pages}
                페이지
              </button>
            </nav>
          )}
        </div>
      ) : (
        <main className="home">
          <p className="wordmark">
            Docu<span>Edit</span>
          </p>
          <div className="home-copy">
            <h1>
              서류를 가리고, 합치고,
              <br />
              줄여서 보내세요.
            </h1>
            <p>고른 파일은 이 휴대폰 안에서만 처리합니다.</p>
          </div>
          <div className="home-actions">
            <button type="button" className="primary" onClick={() => filePicker.current?.click()}>
              서류 열기
            </button>
            <button type="button" className="secondary" onClick={() => camera.current?.click()}>
              사진 찍기
            </button>
          </div>
        </main>
      )}

      {open === 'auto' ? <AutoMaskSheet onClose={close} /> : null}
      {open === 'pages' ? <PagesSheet onClose={close} onAdd={() => filePicker.current?.click()} /> : null}
      {open === 'save' && page ? <SaveSheet onClose={close} /> : null}
      {open === 'leave' ? (
        <Sheet title="처음으로 돌아갈까요?" onClose={close}>
          <p className="hint">저장하지 않은 작업은 사라집니다.</p>
          <button
            type="button"
            className="danger"
            onClick={() => {
              close()
              reset()
            }}
          >
            작업 지우고 나가기
          </button>
        </Sheet>
      ) : null}
      <PasswordSheet />
      <Status busy={busy} toast={toast} />
    </>
  )
}

/** Shown in the top layer, above any open sheet. */
function Status({ busy, toast }: { busy: string | null; toast: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const visible = Boolean(busy || toast)
  useEffect(() => {
    const el = ref.current
    if (!el?.showPopover) return
    if (el.matches(':popover-open')) el.hidePopover()
    if (visible) el.showPopover()
  }, [visible, busy === null])
  return (
    <div ref={ref} popover="manual" className={busy ? 'status busy' : 'status'} role="status" aria-live="polite">
      {busy ? (
        <div className="busy-card">
          <span className="spinner" aria-hidden="true" />
          {busy}
        </div>
      ) : toast ? (
        <div className="toast">{toast}</div>
      ) : null}
    </div>
  )
}
