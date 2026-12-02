import { useEffect, useRef } from 'react'
import { useStore } from '../store'

export function SearchBar() {
  const open = useStore((s) => s.searchOpen)
  const query = useStore((s) => s.searchQuery)
  const hits = useStore((s) => s.searchHits)
  const index = useStore((s) => s.searchIndex)
  const pages = useStore((s) => s.pages)
  const inputRef = useRef<HTMLInputElement>(null)
  const pending = pages.some((page) => page.ocrWords === undefined)

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  if (!open) return null

  return (
    <div className="search-bar">
      <span>찾기</span>
      <input
        ref={inputRef}
        value={query}
        placeholder="한글, 영어, 숫자"
        onChange={(event) => useStore.getState().setSearchQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            if (event.shiftKey) useStore.getState().prevHit()
            else if (hits.length > 0) useStore.getState().nextHit()
            else useStore.getState().runSearch()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            useStore.getState().closeSearch()
          }
        }}
      />
      <span className="search-count">
        {hits.length ? `${index + 1} / ${hits.length}` : query.trim() ? (pending ? '인식 중' : '없음') : pending ? '인식 중' : ''}
      </span>
      <button type="button" className="icon-btn" title="이전" onClick={() => useStore.getState().prevHit()} disabled={hits.length === 0}>
        ↑
      </button>
      <button type="button" className="icon-btn" title="다음" onClick={() => useStore.getState().nextHit()} disabled={hits.length === 0}>
        ↓
      </button>
      <button type="button" className="icon-btn" title="닫기" onClick={() => useStore.getState().closeSearch()}>
        ×
      </button>
    </div>
  )
}
