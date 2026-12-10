import { useEffect } from 'react'
import { useStore } from '../store'
import { requestCloseDocument } from '../lib/unsaved'

export function DocTabs() {
  const documents = useStore((s) => s.documents)
  const activeDocId = useStore((s) => s.activeDocId)
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)

  useEffect(() => {
    document.querySelector('.doc-tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [activeDocId])

  if (documents.length === 0) return null

  const pageNo = Math.max(1, pages.findIndex((page) => page.id === selectedId) + 1)
  const statusText = pages.length ? `${pageNo} / ${pages.length}` : ''

  return (
    <footer className="doc-bar">
      <div
        className="doc-tabs"
        role="tablist"
        aria-label="열린 파일"
        onWheel={(event) => {
          if (event.deltaY === 0) return
          event.currentTarget.scrollLeft += event.deltaY
        }}
      >
        {documents.map((doc) => {
          const active = doc.id === activeDocId
          return (
            <div
              key={doc.id}
              className={`doc-tab${active ? ' active' : ''}`}
              role="tab"
              aria-selected={active}
              title={doc.dirty ? `${doc.name} (저장하지 않음)` : doc.name}
              onClick={() => useStore.getState().selectDocument(doc.id)}
            >
              {doc.dirty ? (
                <span className="doc-tab-dirty" aria-label="저장하지 않음">
                  ●
                </span>
              ) : null}
              <span className="doc-tab-name">{doc.name}</span>
              <button
                type="button"
                className="doc-tab-close"
                title="탭 닫기"
                aria-label={`${doc.name} 닫기`}
                onClick={(event) => {
                  event.stopPropagation()
                  void requestCloseDocument(doc.id)
                }}
              >
                ×
              </button>
            </div>
          )
        })}
      </div>
      {statusText ? <span className="doc-bar-status">{statusText}</span> : null}
    </footer>
  )
}
