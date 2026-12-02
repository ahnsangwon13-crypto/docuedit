import { useLayoutEffect, useRef, useState } from 'react'
import { DOC_TYPE_LABELS, type DocType } from '../types'
import { appendImageFiles } from '../lib/clipboardImage'
import { openedToFiles } from '../lib/files'
import { useStore } from '../store'
import appIcon from '../assets/icon.png'

const TOOLBAR_HEIGHT = 40

interface ToolbarProps {
  onSign: () => void
  onAbout: () => void
  overview: boolean
  onToggleOverview: () => void
}

function fitToolbarScale(available: number, natural: number): number {
  if (available <= 0 || natural <= 0 || natural <= available + 0.5) return 1
  return Math.min(1, available / natural)
}

export function Toolbar({ onSign, onAbout, overview, onToggleOverview }: ToolbarProps) {
  const pages = useStore((s) => s.pages)
  const documents = useStore((s) => s.documents)
  const selectedId = useStore((s) => s.selectedId)
  const tool = useStore((s) => s.tool)
  const zoom = useStore((s) => s.zoom)
  const busy = useStore((s) => s.busy)
  const canUndo = useStore((s) => s.canUndo)
  const selected = pages.find((page) => page.id === selectedId)
  const headerRef = useRef<HTMLElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)

  useLayoutEffect(() => {
    const header = headerRef.current
    const inner = innerRef.current
    if (!header || !inner) return

    const update = (): void => {
      const next = fitToolbarScale(header.clientWidth, inner.scrollWidth)
      setScale((prev) => (Math.abs(prev - next) < 0.0005 ? prev : next))
    }

    const observer = new ResizeObserver(update)
    observer.observe(header)
    for (const child of inner.children) observer.observe(child)
    update()
    void document.fonts?.ready.then(update)
    return () => observer.disconnect()
  }, [selectedId])

  async function openFiles(): Promise<void> {
    const files = openedToFiles(await window.api.openFiles())
    await useStore.getState().addFiles(files)
  }

  async function insertImages(): Promise<void> {
    const files = openedToFiles(await window.api.openImages())
    await appendImageFiles(files)
  }

  return (
    <header
      ref={headerRef}
      className="toolbar"
      style={{ height: TOOLBAR_HEIGHT * scale }}
    >
      <div
        ref={innerRef}
        className="toolbar-inner"
        style={{
          transform: `scale(${scale})`,
          marginBottom: TOOLBAR_HEIGHT * (scale - 1)
        }}
      >
      <div className="toolbar-group brand-group">
        <button
          type="button"
          className="brand"
          title="DocuEdit 정보"
          aria-label="DocuEdit 정보"
          aria-haspopup="dialog"
          onClick={onAbout}
        >
          <img src={appIcon} alt="" width="28" height="28" draggable={false} />
          <div>
            <strong>DocuEdit</strong>
            <span>서류 편집기</span>
          </div>
        </button>
      </div>
      <div className="toolbar-group">
        <button type="button" onClick={() => void openFiles()} disabled={busy}>
          열기
        </button>
        <button type="button" onClick={() => void insertImages()} disabled={busy}>
          이미지 삽입
        </button>
        <button
          type="button"
          title="되돌리기 (Ctrl+Z)"
          aria-label="되돌리기"
          onClick={() => useStore.getState().undo()}
          disabled={busy || !canUndo}
        >
          되돌리기
        </button>
      </div>
      <div className="toolbar-group">
        <button type="button" onClick={() => useStore.getState().openSearch()} disabled={busy || pages.length === 0}>
          찾기
        </button>
        <button
          type="button"
          className={tool === 'select' ? 'active' : ''}
          onClick={() => useStore.getState().setTool('select')}
          disabled={busy || pages.length === 0}
        >
          선택
        </button>
        <button
          type="button"
          className={tool === 'text' ? 'text-tool active' : 'text-tool'}
          title="텍스트"
          aria-label="텍스트"
          onClick={() => useStore.getState().setTool('text')}
          disabled={busy || pages.length === 0}
        >
          T
        </button>
        <button type="button" className={tool === 'sign' ? 'active' : ''} onClick={onSign} disabled={busy || pages.length === 0}>
          서명
        </button>
      </div>
      <div className="toolbar-group">
        <button
          type="button"
          className="icon-btn"
          title="왼쪽 회전"
          aria-label="왼쪽 회전"
          onClick={() => selected && void useStore.getState().rotatePage(selected.id, 'left')}
          disabled={busy || !selected}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M7.5 8H4V4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M4.6 8A8 8 0 1 1 6.2 17.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-btn"
          title="오른쪽 회전"
          aria-label="오른쪽 회전"
          onClick={() => selected && void useStore.getState().rotatePage(selected.id, 'right')}
          disabled={busy || !selected}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M16.5 8H20V4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M19.4 8A8 8 0 1 0 17.8 17.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => selected && useStore.getState().deletePage(selected.id)}
          disabled={busy || !selected}
        >
          삭제
        </button>
        {selected ? (
          <select
            value={selected.docType}
            disabled={busy}
            onChange={(event) => useStore.getState().setDocType(selected.id, event.target.value as DocType)}
          >
            {Object.entries(DOC_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="toolbar-group">
        <button type="button" onClick={() => useStore.getState().zoomOut()} disabled={busy || pages.length === 0 || zoom <= 0.25}>
          −
        </button>
        <button type="button" className="zoom-value" onClick={() => useStore.getState().resetZoom()} disabled={busy || pages.length === 0}>
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" onClick={() => useStore.getState().zoomIn()} disabled={busy || pages.length === 0 || zoom >= 4}>
          +
        </button>
        <button type="button" onClick={() => useStore.getState().resetZoom()} disabled={busy || pages.length === 0}>
          맞춤
        </button>
        <button
          type="button"
          className={overview ? 'active' : ''}
          title="페이지를 모두 보고 순서를 바꿉니다. Ctrl·Shift로 여러 장을 고른 뒤 같이 옮길 수 있습니다."
          aria-pressed={overview}
          onClick={onToggleOverview}
          disabled={busy || pages.length === 0}
        >
          순서바꾸기
        </button>
      </div>
      <div className="toolbar-group toolbar-end">
        <button
          type="button"
          title="병합 PDF를 최대 20MB로 저장합니다"
          onClick={() => void useStore.getState().exportPdf()}
          disabled={busy || pages.length === 0}
        >
          용량 최적화
        </button>
        <button
          type="button"
          title="다른 이름으로 저장 (Ctrl+Shift+S)"
          onClick={() => void useStore.getState().saveDocumentAs()}
          disabled={busy || pages.length === 0}
        >
          다른 이름으로 저장
        </button>
        <button
          type="button"
          className="primary"
          title="저장 (Ctrl+S). 경로가 있으면 그 파일을 덮어씁니다."
          onClick={() => void useStore.getState().saveDocument()}
          disabled={busy || pages.length === 0}
        >
          저장
        </button>
        <select
          className="convert-select"
          value=""
          disabled={busy || pages.length === 0}
          aria-label="변환"
          onChange={(event) => {
            const value = event.target.value
            const store = useStore.getState()
            if (value === 'jpg') void store.exportImages({ format: 'jpeg' })
            else if (value === 'png') void store.exportImages({ format: 'png' })
            else if (value === 'jpg-page') void store.exportImages({ format: 'jpeg', selectedOnly: true })
            else if (value === 'png-page') void store.exportImages({ format: 'png', selectedOnly: true })
            else if (value === 'pdf-page') void store.exportPdf({ selectedOnly: true })
            else if (value === 'pdf-all') void store.exportPdfAll()
          }}
        >
          <option value="" disabled>
            변환
          </option>
          <option value="jpg">JPG로 저장</option>
          <option value="png">PNG로 저장</option>
          {pages.length > 1 ? (
            <>
              <option value="jpg-page">현재 페이지 JPG로</option>
              <option value="png-page">현재 페이지 PNG로</option>
              <option value="pdf-page">현재 페이지 PDF로</option>
            </>
          ) : null}
          {documents.length > 1 ? <option value="pdf-all">모든 탭 합쳐 PDF 저장</option> : null}
        </select>
      </div>
      </div>
    </header>
  )
}
