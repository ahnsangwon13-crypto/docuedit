import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { App as Phone } from '@capacitor/app'
import { cancelPdfPassword, getPasswordPromptState } from '../../src/renderer/src/lib/passwordPrompt'
import { isApp } from './deliver'
import { ColorSheet } from './ColorPicker'
import { isItem } from './items'
import { ItemBar, SignSheet, TextSheet } from './ItemViews'
import { PageView, TurnButtons } from './PageView'
import { ScanView, type ScanStep } from './ScanView'
import { AutoMaskSheet, PagesSheet, PasswordSheet, SaveSheet, Sheet } from './Sheets'
import { useApp } from './store'

type Open = 'tools' | 'auto' | 'text' | 'edit' | 'color' | 'sign' | 'pages' | 'save' | 'leave' | null

const icon = (d: string): ReactNode => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
const ICONS = {
  add: icon('M12 5v14M5 12h14'),
  edit: icon('M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5M18.5 3.5a2.1 2.1 0 0 1 3 3L12 16l-4 1 1-4Z'),
  mask: icon('M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 10h10v4H7z'),
  text: icon('M5 7V5h14v2M12 5v14M9 19h6'),
  sign: icon('M4 15l1-4L15 1l3 3L8 14zM4 20c3 0 3-2 6-2s3 2 6 2 3-1 4-1'),
  scan: icon('M7 4 4.5 19.5 19 20 18 5zM8.5 9l6 .4M8 13l6.800 .3'),
  rotate: icon('M20 11a8 8 0 1 0-2.3 6M20 5v6h-6'),
  pages: icon('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
  undo: icon('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'),
  back: icon('m15 5-7 7 7 7')
}

export default function App() {
  const { pages, index, busy, toast, history, maskColor, setMaskColor, selected, select, sheets, offers, dismissOffer, openFiles, rotate, undo, reset, setToast } = useApp()
  const [open, setOpen] = useState<Open>(null)
  const [masking, setMasking] = useState(false)
  const [scan, setScan] = useState<ScanStep | null>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const close = useCallback(() => setOpen(null), [])
  const page = pages[index]
  const chosen = page?.overlays.find((o) => o.id === selected)
  const item = isItem(chosen) && !masking ? chosen : null

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast, setToast])

  useEffect(() => {
    if (!pages.length) {
      setMasking(false)
      setScan(null)
      setOpen(null)
      return
    }
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [pages.length])

  useEffect(() => {
    if (open !== 'tools') return
    if (masking || item || scan) {
      setOpen(null)
      return
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, masking, item, scan])

  // Android's back button steps out one level at a time instead of dropping the work.
  const back = useRef<() => void>(() => undefined)
  back.current = () => {
    if (getPasswordPromptState()) cancelPdfPassword()
    else if (busy) return
    else if (open) setOpen(null)
    else if (scan) setScan(scan === 'look' ? 'corners' : null)
    else if (item) select(null)
    else if (masking) setMasking(false)
    else if (pages.length) setOpen('leave')
    else void Phone.exitApp()
  }
  useEffect(() => {
    if (!isApp) return
    const listener = Phone.addListener('backButton', () => back.current())
    return () => void listener.then((handle) => handle.remove())
  }, [])

  const picked = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])]
    event.target.value = ''
    void openFiles(files)
  }

  return (
    <>
      <input ref={filePicker} data-testid="files" type="file" hidden multiple accept="application/pdf,image/*" onChange={picked} />
      <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={picked} />

      {page && scan ? (
        <ScanView key={page.imageUrl} page={page} step={scan} setStep={setScan} onClose={() => setScan(null)} />
      ) : page ? (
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

          <PageView page={page} masking={masking} onEditText={() => setOpen('edit')} />

          {/* Always there: Android's screen reader misses an offer that comes back with a page turn otherwise. */}
          <div aria-live="polite">
            {!masking && !item && offers.includes(page.imageUrl) ? (
              <div className="offer">
                <p>{sheets[page.imageUrl] ? '사진 속 종이만 반듯하게 펼 수 있습니다.' : '그림자를 지우고 선명하게 할 수 있습니다.'}</p>
                <button type="button" className="text-button" onClick={() => dismissOffer(page.imageUrl)}>
                  괜찮아요
                </button>
                <button type="button" className="save" onClick={() => setScan('corners')}>
                  보정하기
                </button>
              </div>
            ) : null}
          </div>

          {masking ? (
            <div className="mask-bar">
              <div className="mask-help">
                <p>
                  가릴 글자 위에 선을 그어 주세요.
                  <br />
                  두 손가락으로 확대할 수 있습니다.
                </p>
                <TurnButtons className="mask-turn" />
              </div>
              <div className="colors" role="group" aria-label="가리는 색">
                <button type="button" aria-pressed={maskColor === '#111111'} onClick={() => setMaskColor('#111111')}>
                  <i className="black" />
                  검정
                </button>
                <button type="button" aria-pressed={maskColor === '#ffffff'} onClick={() => setMaskColor('#ffffff')}>
                  <i />
                  흰색
                </button>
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
          ) : item ? (
            <ItemBar item={item} page={page} onEdit={() => setOpen('edit')} onColor={() => setOpen('color')} />
          ) : (
            <>
              {open === 'tools' ? (
                <>
                  <div className="tray-backdrop" onClick={close} aria-hidden="true" />
                  <div className="tray" role="group" aria-label="편집 기능">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(null)
                        select(null)
                        setMasking(true)
                      }}
                    >
                      {ICONS.mask}
                      가리기
                    </button>
                    <button type="button" onClick={() => setOpen('text')}>
                      {ICONS.text}
                      텍스트
                    </button>
                    <button type="button" onClick={() => setOpen('sign')}>
                      {ICONS.sign}
                      서명
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(null)
                        setScan('corners')
                      }}
                    >
                      {ICONS.scan}
                      보정
                    </button>
                  </div>
                </>
              ) : null}
              <nav className="tools" aria-label="도구">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(null)
                    filePicker.current?.click()
                  }}
                >
                  {ICONS.add}
                  추가
                </button>
                <button
                  type="button"
                  aria-expanded={open === 'tools'}
                  aria-pressed={open === 'tools'}
                  onClick={() => setOpen((now) => (now === 'tools' ? null : 'tools'))}
                >
                  {ICONS.edit}
                  편집
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(null)
                    void rotate()
                  }}
                >
                  {ICONS.rotate}
                  회전
                </button>
                <button type="button" onClick={() => setOpen('pages')}>
                  {ICONS.pages}
                  페이지
                </button>
              </nav>
            </>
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
      {open === 'text' && page ? <TextSheet item={null} onClose={close} /> : null}
      {open === 'edit' && item ? <TextSheet item={item} onClose={close} /> : null}
      {open === 'color' && item ? <ColorSheet item={item} onClose={close} /> : null}
      {open === 'sign' && page ? <SignSheet onClose={close} /> : null}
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
