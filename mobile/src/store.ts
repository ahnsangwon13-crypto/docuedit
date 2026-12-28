import { create } from 'zustand'
import { pagesToPdf } from '../../src/renderer/src/lib/export'
import { isPdfFile, streamPdfPages } from '../../src/renderer/src/lib/files'
import { canvasToJpegUrl, loadImage, rotateBox, rotateImageUrl } from '../../src/renderer/src/lib/images'
import { recognizePage, setOcrProgressHandler } from '../../src/renderer/src/lib/ocr'
import { forgetPdfPage, registerRotatedPage } from '../../src/renderer/src/lib/pdfSource'
import { makePiiMaskOverlays } from '../../src/renderer/src/lib/piiMask'
import { forgetThumbnail } from '../../src/renderer/src/lib/thumbs'
import type { EraseOverlay, PageItem, PiiKind } from '../../src/renderer/src/types'

/** A4's long edge in page units (PDF points x 2), so photos come out as normal-sized pages. */
const A4_LONG = 1684
const PHOTO_MAX_EDGE = 3200
const HISTORY_LIMIT = 30

export interface SavedPdf {
  file: File
  withinLimit: boolean
}

interface State {
  pages: PageItem[]
  index: number
  busy: string | null
  toast: string | null
  history: PageItem[][]
  openFiles: (files: File[]) => Promise<void>
  goTo: (index: number) => void
  /** Adds what one finger stroke covered, given in page coordinates. */
  addStroke: (points: [number, number][], size: number) => void
  removeMask: (id: string) => void
  autoMask: (kinds: PiiKind[]) => Promise<void>
  rotate: () => Promise<void>
  removePage: (id: string) => void
  reorder: (ids: string[]) => void
  undo: () => void
  makePdf: (name: string, maxBytes: number) => Promise<SavedPdf | null>
  reset: () => void
  setToast: (toast: string | null) => void
}

async function photoToPage(file: File): Promise<PageItem> {
  const source = URL.createObjectURL(file)
  try {
    const image = await loadImage(source).catch(() => {
      throw new Error(`${file.name} 사진을 열 수 없습니다. JPG나 PNG 파일을 골라 주세요.`)
    })
    const edge = Math.max(image.naturalWidth, image.naturalHeight)
    const scale = Math.min(1, PHOTO_MAX_EDGE / edge)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('사진을 처리할 수 없습니다.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    // Redrawing also drops the photo's location data and bakes in its orientation.
    const imageUrl = await canvasToJpegUrl(canvas, 0.93)
    const unit = A4_LONG / Math.max(canvas.width, canvas.height)
    const page: PageItem = {
      id: crypto.randomUUID(),
      sourceName: file.name,
      imageUrl,
      width: Math.round(canvas.width * unit),
      height: Math.round(canvas.height * unit),
      docType: 'other',
      overlays: []
    }
    canvas.width = 0
    canvas.height = 0
    return page
  } finally {
    URL.revokeObjectURL(source)
  }
}

export const useApp = create<State>((set, get) => {
  /** Applies a change that can be undone, and frees page images nothing refers to any more. */
  const commit = (pages: PageItem[], index = get().index): void => {
    const before = get()
    const history = [...before.history, before.pages].slice(-HISTORY_LIMIT)
    set({ pages, history, index: Math.max(0, Math.min(index, pages.length - 1)) })
    release([...before.history.flat(), ...before.pages])
  }

  const release = (candidates: PageItem[]): void => {
    const { pages, history } = get()
    const kept = new Set([...pages, ...history.flat()].map((page) => page.imageUrl))
    for (const url of new Set(candidates.map((page) => page.imageUrl))) {
      if (kept.has(url)) continue
      forgetPdfPage(url)
      forgetThumbnail(url)
      URL.revokeObjectURL(url)
    }
  }

  const patchPage = (id: string, patch: (page: PageItem) => PageItem): PageItem[] =>
    get().pages.map((page) => (page.id === id ? patch(page) : page))

  return {
    pages: [],
    index: 0,
    busy: null,
    toast: null,
    history: [],

    openFiles: async (files) => {
      if (!files.length || get().busy) return
      const added: PageItem[] = []
      const problems: string[] = []
      set({ busy: '불러오는 중' })
      for (const file of files) {
        try {
          if (isPdfFile(file)) {
            await streamPdfPages(file, (busy) => set({ busy }), (page) => added.push(page))
          } else {
            set({ busy: `${file.name} 불러오는 중` })
            added.push(await photoToPage(file))
          }
        } catch (error) {
          problems.push(error instanceof Error ? error.message : `${file.name} 파일을 열지 못했습니다.`)
        }
      }
      const { pages } = get()
      if (added.length) commit([...pages, ...added], pages.length)
      set({ busy: null, toast: problems[0] ?? null })
      if (!pages.length) set({ history: [] })
    },

    goTo: (index) => set({ index: Math.max(0, Math.min(index, get().pages.length - 1)) }),

    addStroke: (points, size) => {
      const page = get().pages[get().index]
      if (!page || points.length < 2) return
      const xs = points.map(([x]) => x)
      const ys = points.map(([, y]) => y)
      const x = Math.min(...xs) - size / 2
      const y = Math.min(...ys) - size / 2
      const width = Math.max(...xs) + size / 2 - x
      const height = Math.max(...ys) + size / 2 - y
      const mask: EraseOverlay = {
        id: crypto.randomUUID(),
        type: 'erase',
        x,
        y,
        width,
        height,
        color: '#111111',
        mask: true,
        stroke: { points: points.map(([px, py]) => [(px - x) / width, (py - y) / height]), size }
      }
      commit(patchPage(page.id, (item) => ({ ...item, overlays: [...item.overlays, mask] })))
    },

    removeMask: (id) => {
      const page = get().pages[get().index]
      if (!page) return
      commit(patchPage(page.id, (item) => ({ ...item, overlays: item.overlays.filter((o) => o.id !== id) })))
    },

    autoMask: async (kinds) => {
      if (get().busy || !kinds.length) return
      const total = get().pages.length
      let found = 0
      let unread = 0
      const next: PageItem[] = []
      try {
        for (const [i, page] of get().pages.entries()) {
          const where = total > 1 ? ` (${i + 1}/${total})` : ''
          set({ busy: `글자를 읽는 중${where}` })
          let ready = page
          if (!page.ocrWords) {
            setOcrProgressHandler((message) => set({ busy: `${message}${where}` }))
            try {
              const read = await recognizePage(page.imageUrl, { width: page.width, height: page.height })
              ready = { ...page, ocrWords: read.words, ocrText: read.text, ocrSource: read.source }
            } catch {
              unread += 1
            }
          }
          // A half-rubbed number is still masked in full; only numbers already boxed are skipped.
          const boxed = ready.overlays.filter((o) => o.type === 'erase' && !o.stroke)
          const masks = makePiiMaskOverlays(ready.ocrWords ?? [], kinds, ready.width, ready.height).filter(
            (m) => !boxed.some((o) => o.x <= m.x + 1 && o.y <= m.y + 1 && o.x + o.width >= m.x + m.width - 1 && o.y + o.height >= m.y + m.height - 1)
          )
          found += masks.length
          next.push(masks.length ? { ...ready, overlays: [...ready.overlays, ...masks] } : ready)
        }
        const first = next.findIndex((page, i) => page.overlays.length > get().pages[i].overlays.length)
        if (found) commit(next, first)
        else set({ pages: next })
        set({
          toast: unread
            ? `${unread}쪽은 글자를 읽지 못했습니다. 직접 문질러 가려 주세요.`
            : found
              ? `${found}곳을 가렸습니다. 빠진 곳이 없는지 확인해 주세요.`
              : '찾지 못했습니다. 가릴 곳을 손가락으로 문질러 주세요.'
        })
      } finally {
        setOcrProgressHandler(null)
        set({ busy: null })
      }
    },

    rotate: async () => {
      const page = get().pages[get().index]
      if (!page || get().busy) return
      set({ busy: '돌리는 중' })
      try {
        const turned = await rotateImageUrl(page.imageUrl, 'right')
        registerRotatedPage(page.imageUrl, turned.url, 'right')
        commit(
          patchPage(page.id, (item) => ({
            ...item,
            imageUrl: turned.url,
            width: item.height,
            height: item.width,
            overlays: item.overlays.map((o) => {
              const turnedBox = { ...o, ...rotateBox(o, item.width, item.height, 'right') }
              if (turnedBox.type !== 'erase' || !turnedBox.stroke) return turnedBox
              const { points, size } = turnedBox.stroke
              return { ...turnedBox, stroke: { size, points: points.map(([u, v]): [number, number] => [1 - v, u]) } }
            }),
            // Read again when needed: words found sideways are not usable.
            ocrWords: undefined,
            ocrText: undefined,
            ocrSource: undefined
          }))
        )
      } catch {
        set({ toast: '페이지를 돌리지 못했습니다.' })
      } finally {
        set({ busy: null })
      }
    },

    removePage: (id) => {
      const { pages, index } = get()
      const at = pages.findIndex((page) => page.id === id)
      if (at < 0) return
      commit(pages.filter((page) => page.id !== id), at < index ? index - 1 : index)
      set({ toast: '페이지를 삭제했습니다.' })
    },

    reorder: (ids) => {
      const { pages, index } = get()
      const current = pages[index]?.id
      const next = ids.map((id) => pages.find((page) => page.id === id)).filter((page): page is PageItem => Boolean(page))
      if (next.length === pages.length) commit(next, Math.max(0, next.findIndex((page) => page.id === current)))
    },

    undo: () => {
      const { history, pages, index } = get()
      const previous = history[history.length - 1]
      if (!previous) return
      set({ pages: previous, history: history.slice(0, -1), index: Math.max(0, Math.min(index, previous.length - 1)) })
      release(pages)
    },

    makePdf: async (name, maxBytes) => {
      if (get().busy) return null
      set({ busy: 'PDF를 만드는 중' })
      try {
        const result = await pagesToPdf(get().pages, (busy) => set({ busy }), { maxBytes })
        const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.pdf$/i, '').trim() || '서류'
        return {
          file: new File([result.data], `${clean}.pdf`, { type: 'application/pdf' }),
          withinLimit: result.withinLimit
        }
      } catch {
        set({ toast: 'PDF를 만들지 못했습니다. 페이지 수를 줄여 다시 시도해 주세요.' })
        return null
      } finally {
        set({ busy: null })
      }
    },

    reset: () => {
      const { pages, history } = get()
      set({ pages: [], history: [], index: 0, toast: null })
      release([...pages, ...history.flat()])
    },

    setToast: (toast) => set({ toast })
  }
})
