import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { IconChevronDown, IconChevronUp, IconClose, IconEdit } from './icons'

export function SearchBar() {
  const open = useStore((s) => s.searchOpen)
  const query = useStore((s) => s.searchQuery)
  const hits = useStore((s) => s.searchHits)
  const index = useStore((s) => s.searchIndex)
  const pages = useStore((s) => s.pages)
  const busy = useStore((s) => s.busy)
  const inputRef = useRef<HTMLInputElement>(null)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const [replacement, setReplacement] = useState('')
  const pending = pages.some((page) => page.ocrWords === undefined)
  const editable = (hits[index]?.words.length ?? 0) > 0
  const editableCount = hits.filter((hit) => hit.words.length > 0).length

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  if (!open) return null

  function runReplaceAll(): void {
    if (busy || editableCount === 0) return
    void useStore.getState().replaceAllSearchHits(replacement)
  }

  return (
    <div className="search-bar" role="search">
      <div className="search-row">
        <label className="search-field">
          <input
            ref={inputRef}
            value={query}
            placeholder="찾기 · 한글, 영어, 숫자"
            aria-label="찾기"
            spellCheck={false}
            onChange={(event) => useStore.getState().setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                const store = useStore.getState()
                store.flushSearch()
                const fresh = useStore.getState()
                if ((fresh.searchHits[fresh.searchIndex]?.words.length ?? 0) > 0) fresh.requestRedact()
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                const store = useStore.getState()
                if (store.flushSearch()) return
                if (event.shiftKey) store.prevHit()
                else if (store.searchHits.length > 0) store.nextHit()
                else store.runSearch()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                useStore.getState().closeSearch()
              }
            }}
          />
          <span className="search-count" aria-live="polite">
            {hits.length ? `${index + 1}/${hits.length}` : query.trim() ? (pending ? '인식 중' : '없음') : pending ? '인식 중' : ''}
          </span>
        </label>
        <button type="button" title="이전 (Shift+Enter)" aria-label="이전" onClick={() => useStore.getState().prevHit()} disabled={hits.length === 0}>
          <IconChevronUp />
        </button>
        <button type="button" title="다음 (Enter)" aria-label="다음" onClick={() => useStore.getState().nextHit()} disabled={hits.length === 0}>
          <IconChevronDown size={18} />
        </button>
        <span className="search-sep" aria-hidden="true" />
        <button
          type="button"
          className="search-edit"
          title="수정 (Ctrl+Enter) · 찾은 글자를 바로 고칩니다. 다 지우면 삭제"
          onClick={() => useStore.getState().requestRedact()}
          disabled={!editable}
        >
          <IconEdit />
          수정
        </button>
        <button
          type="button"
          className={`search-edit${replaceOpen ? ' active' : ''}`}
          title="찾은 결과를 한 번에 바꾸기"
          onClick={() => setReplaceOpen((v) => !v)}
        >
          바꾸기
        </button>
        <button type="button" title="닫기 (Esc)" aria-label="닫기" onClick={() => useStore.getState().closeSearch()}>
          <IconClose size={18} />
        </button>
      </div>
      {replaceOpen ? (
        <div className="search-replace-row">
          <input
            value={replacement}
            placeholder="바꿀 내용 (비우면 모두 삭제)"
            aria-label="바꿀 내용"
            spellCheck={false}
            onChange={(event) => setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Enter') {
                event.preventDefault()
                runReplaceAll()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setReplaceOpen(false)
              }
            }}
          />
          <button
            type="button"
            className="primary"
            disabled={busy || editableCount === 0}
            onClick={runReplaceAll}
          >
            모두 바꾸기 ({editableCount})
          </button>
        </div>
      ) : null}
    </div>
  )
}
