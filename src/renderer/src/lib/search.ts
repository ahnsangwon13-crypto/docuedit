import type { OcrWord, PageItem } from '../types'
import { visibleWords } from './piiMask'

export interface SearchHit {
  id: string
  pageId: string
  x: number
  y: number
  width: number
  height: number
  /** Recognized words covered by the hit. Empty when the match is only in text boxes. */
  words: OcrWord[]
}

export function normalizeSearch(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
}

export function findHits(pages: PageItem[], query: string): SearchHit[] {
  const needle = normalizeSearch(query)
  if (!needle) return []

  const hits: SearchHit[] = []
  for (const page of pages) {
    const ocrWords = visibleWords(page)
    const items = [
      ...ocrWords,
      ...page.overlays
        .filter((overlay) => overlay.type === 'text')
        .map((overlay) => ({
          text: overlay.text,
          x: overlay.x,
          y: overlay.y,
          width: overlay.width,
          height: overlay.height
        }))
    ]

    let haystack = ''
    const charToItem: number[] = []
    items.forEach((item, index) => {
      const chunk = normalizeSearch(item.text)
      haystack += chunk
      for (let i = 0; i < chunk.length; i += 1) charToItem.push(index)
    })

    let from = 0
    while (from <= haystack.length - needle.length) {
      const at = haystack.indexOf(needle, from)
      if (at < 0) break
      const indexes = [...new Set(charToItem.slice(at, at + needle.length))]
      const boxes = indexes.map((index) => items[index]).filter(Boolean)
      if (boxes.length > 0) {
        const x = Math.min(...boxes.map((box) => box.x))
        const y = Math.min(...boxes.map((box) => box.y))
        hits.push({
          id: `${page.id}-${at}`,
          pageId: page.id,
          x,
          y,
          width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
          height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
          words: indexes.filter((index) => index < ocrWords.length).map((index) => ocrWords[index])
        })
      }
      from = at + Math.max(1, needle.length)
    }
  }
  return hits
}
