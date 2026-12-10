import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import { IconChevronDown, IconChevronUp, IconClose, IconEdit } from './icons'

export function SearchBar() {
  const open = useStore((s) => s.searchOpen)
  const query = useStore((s) => s.searchQuery)
  const hits = useStore((s) => s.searchHits)
  const index = useStore((s) => s.searchIndex)
  const pages = useStore((s) => s.pages)
  const inputRef = useRef<HTMLInputElement>(null)
  const pending = pages.some((page) => page.ocrWords === undefined)
  const editable = (hits[index]?.words.length ?? 0) > 0

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  if (!open) return null

  return (
    <div className="search-bar" role="search">
      <label className="search-field">
        <input
          ref={inputRef}
          value={query}
          placeholder="찾기 · 한글, 영어, 숫자"
          aria-label="찾기"
          spellCheck={false}
          onChange={(event) => useStore.getState().setSearchQuery(event.target.value)}
          onKeyDown={(event) => {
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
              // A query still waiting on the debounce lands on its first hit instead of stepping past it.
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
      <button type="button" title="닫기 (Esc)" aria-label="닫기" onClick={() => useStore.getState().closeSearch()}>
        <IconClose size={18} />
      </button>
    </div>
  )
}
