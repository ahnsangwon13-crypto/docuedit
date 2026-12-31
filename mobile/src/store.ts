import { create } from 'zustand'
import { pagesToPdf } from '../../src/renderer/src/lib/export'
import { isPdfFile, streamPdfPages } from '../../src/renderer/src/lib/files'
import { canvasToJpegUrl, loadImage, rotateBox, rotateImageUrl } from '../../src/renderer/src/lib/images'
import { recognizePage, setOcrProgressHandler } from '../../src/renderer/src/lib/ocr'
import { forgetPdfPage, registerRotatedPage } from '../../src/renderer/src/lib/pdfSource'
import { makePiiMaskOverlays } from '../../src/renderer/src/lib/piiMask'
import { forgetThumbnail } from '../../src/renderer/src/lib/thumbs'
import { enhancePageImage, type QuadCorners, type ScanFilter } from '../../src/renderer/src/lib/scanEnhance'
import { DEFAULT_FONT } from '../../src/renderer/src/lib/textMetrics'
import type { EraseOverlay, OcrWord, PageItem, PiiKind } from '../../src/renderer/src/types'
import { lastColor, recolour, rememberColor } from './colors'
import { hangulToPages, isHangulFile, isOfficeFile, officeToPdf } from './convert'
import { forgetFiles } from './deliver'
import { fitItem, isItem, readyForPdf, TEXT_SIZE, turnItem, type Item, type SavedSignature } from './items'
import { carryOverlays, isWhole, scannedSize, suggestCorners } from './scan'
import { snapStroke, strokeBox, type Box, type Stroke } from './snap'

/** A4's long edge in page units (PDF points x 2), so photos come out as normal-sized pages. */
const A4_LONG = 1684
const PHOTO_MAX_EDGE = 3200
const HISTORY_LIMIT = 30

export interface SavedPdf {
  file: File
  withinLimit: boolean
  encrypted?: boolean
}

export type MaskColor = '#111111' | '#ffffff'
const COLOR_KEY = 'docuedit.mobile.maskColor'

function savedColor(): MaskColor {
  try {
    return localStorage.getItem(COLOR_KEY) === '#ffffff' ? '#ffffff' : '#111111'
  } catch {
    return '#111111'
  }
}

/** The middle of what is on screen, in page units: where new text and signatures go. */
export const viewCenter = { x: 0, y: 0 }

interface State {
  /** The mask, text or signature being worked on. */
  selected: string | null
  select: (id: string | null) => void
  textColor: string
  addText: (text: string, color: string) => void
  /** Empty text removes the box. */
  editText: (id: string, text: string, color: string) => void
  addSignature: (signature: SavedSignature) => void
  updateItem: (item: Item) => void
  setItemColor: (id: string, color: string) => Promise<void>
  maskColor: MaskColor
  setMaskColor: (color: MaskColor) => void
  pages: PageItem[]
  index: number
  busy: string | null
  toast: string | null
  history: PageItem[][]
  openFiles: (files: File[]) => Promise<void>
  goTo: (index: number) => void
  /** Strokes being fitted to the text under them. */
  settling: { id: string; pageId: string; points: Stroke }[]
  /** Masks the text one finger stroke (in page coordinates) went over with straight boxes. */
  rub: (points: Stroke) => Promise<void>
  /** Starts reading the current page, so the first stroke does not have to wait. */
  prepare: () => void
  removeOverlay: (id: string) => void
  autoMask: (kinds: PiiKind[]) => Promise<void>
  rotate: () => Promise<void>
  /** Sheets found in newly opened photos, by page image; null when none was found. */
  sheets: Record<string, QuadCorners | null>
  /** Photos whose correction is still on offer. */
  offers: string[]
  dismissOffer: (imageUrl: string) => void
  applyScan: (page: PageItem, corners: QuadCorners, look: ScanFilter) => Promise<void>
  removePage: (id: string) => void
  reorder: (ids: string[]) => void
  undo: () => void
  makePdf: (
    name: string,
    maxBytes: number,
    opts?: { password?: string; clearSourcePassword?: boolean }
  ) => Promise<SavedPdf | null>
  reset: () => void
  setToast: (toast: string | null) => void
}

// Recognized words by page image: undo and page changes bring the same image back.
const readings = new Map<string, { words?: OcrWord[]; done: Promise<OcrWord[]> }>()

function readWords(page: PageItem): { words?: OcrWord[]; done: Promise<OcrWord[]> } {
  if (page.ocrWords) return { words: page.ocrWords, done: Promise.resolve(page.ocrWords) }
  const known = readings.get(page.imageUrl)
  if (known) return known
  const reading: { words?: OcrWord[]; done: Promise<OcrWord[]> } = {
    done: recognizePage(page.imageUrl, { width: page.width, height: page.height }).then((read) => (reading.words = read.words))
  }
  readings.set(page.imageUrl, reading)
  reading.done.catch(() => readings.delete(page.imageUrl))
  return reading
}

const maskOf = (box: Box, color: string): EraseOverlay => ({ id: crypto.randomUUID(), type: 'erase', ...box, color, mask: true })

async function photoToPage(file: File): Promise<PageItem> {
  const source = URL.createObjectURL(file)
  try {
    const image = await loadImage(source).catch(() => {
      throw new Error(`${file.name} 파일은 열 수 없습니다. PDF, 사진, Word, Excel, PowerPoint, 한글 파일을 골라 주세요.`)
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
      readings.delete(url)
      URL.revokeObjectURL(url)
    }
  }

  const patchPage = (id: string, patch: (page: PageItem) => PageItem): PageItem[] =>
    get().pages.map((page) => (page.id === id ? patch(page) : page))

  const place = (page: PageItem, item: Item): void => {
    let { x, y } = viewCenter
    // A second item would otherwise land exactly on the first.
    while (page.overlays.some((o) => isItem(o) && Math.abs(o.x + o.width / 2 - x) < 12 && Math.abs(o.y + o.height / 2 - y) < 12) && y < page.height) y += 44
    const placed = fitItem({ ...item, x: x - item.width / 2, y: y - item.height / 2 }, page)
    commit(patchPage(page.id, (now) => ({ ...now, overlays: [...now.overlays, placed] })))
    set({ selected: placed.id })
  }

  return {
    selected: null,
    textColor: lastColor('text'),

    select: (selected) => set({ selected }),

    addText: (raw, color) => {
      const page = get().pages[get().index]
      const text = raw.replace(/\r/g, '').replace(/\t/g, '    ').trimEnd()
      if (!page || !text.trim()) return
      set({ textColor: color })
      rememberColor('text', color)
      const box = { id: crypto.randomUUID(), type: 'text' as const, x: 0, y: 0, width: 0, height: 0, text, fontSize: TEXT_SIZE, fontFamily: DEFAULT_FONT, bold: false, color, fillBg: false }
      place(page, fitItem(box, page))
    },

    editText: (id, raw, color) => {
      const page = get().pages[get().index]
      const item = page?.overlays.find((o) => o.id === id)
      if (item?.type !== 'text') return
      const text = raw.replace(/\r/g, '').replace(/\t/g, '    ').trimEnd()
      set({ textColor: color })
      rememberColor('text', color)
      if (!text.trim()) get().removeOverlay(id)
      else if (text !== item.text || color !== item.color) get().updateItem(fitItem({ ...item, text, color }, page))
    },

    addSignature: ({ dataUrl, width, height, color }) => {
      const page = get().pages[get().index]
      if (!page) return
      const size = Math.min((page.width * 0.3) / width, (page.height * 0.12) / height)
      place(page, { id: crypto.randomUUID(), type: 'signature', x: 0, y: 0, width: width * size, height: height * size, dataUrl, color })
    },

    setItemColor: async (id, color) => {
      const page = get().pages[get().index]
      const find = (): Item | undefined => get().pages.find((p) => p.id === page?.id)?.overlays.filter(isItem).find((o) => o.id === id)
      const before = find()
      if (!page || !before || before.color === color) return
      const dataUrl = before.type === 'signature' ? await recolour(before.dataUrl, color).catch(() => null) : ''
      // Looked up again, because it may have been moved or removed while the drawing was repainted.
      const item = find()
      if (!item) return
      if (dataUrl === null) {
        set({ toast: '색을 바꾸지 못했습니다. 다시 시도해 주세요.' })
        return
      }
      const kind = item.type === 'text' ? 'text' : 'sign'
      rememberColor(kind, color)
      if (kind === 'text') set({ textColor: color })
      const next: Item = item.type === 'text' ? { ...item, color } : { ...item, color, dataUrl }
      commit(patchPage(page.id, (now) => ({ ...now, overlays: now.overlays.map((o) => (o.id === id ? next : o)) })))
    },

    updateItem: (item) => {
      const page = get().pages[get().index]
      if (page) commit(patchPage(page.id, (now) => ({ ...now, overlays: now.overlays.map((o) => (o.id === item.id ? item : o)) })))
    },

    pages: [],
    index: 0,
    busy: null,
    toast: null,
    history: [],
    settling: [],
    sheets: {},
    offers: [],
    maskColor: savedColor(),

    setMaskColor: (maskColor) => {
      set({ maskColor })
      try {
        localStorage.setItem(COLOR_KEY, maskColor)
      } catch {
        /* storage unavailable */
      }
    },

    openFiles: async (files) => {
      if (!files.length || get().busy) return
      const added: PageItem[] = []
      const problems: string[] = []
      const sheets: Record<string, QuadCorners | null> = {}
      let converted = false
      set({ busy: '불러오는 중' })
      for (const file of files) {
        try {
          if (isPdfFile(file)) {
            await streamPdfPages(file, (busy) => set({ busy }), (page) => added.push(page))
          } else if (isHangulFile(file)) {
            await hangulToPages(file, (busy) => set({ busy }), (page) => added.push(page))
            converted = true
          } else if (isOfficeFile(file)) {
            const pdf = await officeToPdf(file, (busy) => set({ busy }))
            await streamPdfPages(pdf, (busy) => set({ busy }), (page) => added.push(page))
            converted = true
          } else {
            set({ busy: `${file.name} 불러오는 중` })
            const page = await photoToPage(file)
            added.push(page)
            sheets[page.imageUrl] = await suggestCorners(page)
          }
        } catch (error) {
          problems.push(error instanceof Error ? error.message : `${file.name} 파일을 열지 못했습니다.`)
        }
      }
      const { pages } = get()
      if (added.length) commit([...pages, ...added], pages.length)
      set({ sheets: { ...get().sheets, ...sheets }, offers: [...get().offers, ...Object.keys(sheets)] })
      set({ busy: null, toast: problems[0] ?? (converted ? '원본과 모양이 조금 다를 수 있습니다. 확인해 주세요.' : null) })
      if (!pages.length) set({ history: [] })
    },

    goTo: (index) => set({ selected: null, index: Math.max(0, Math.min(index, get().pages.length - 1)) }),

    prepare: () => {
      const page = get().pages[get().index]
      if (page) void readWords(page).done.catch(() => undefined)
    },

    rub: async (points) => {
      const page = get().pages[get().index]
      if (!page || points.length < 2) return
      const color = get().maskColor
      const put = (boxes: Box[]): string[] => {
        const masks = boxes.map((box) => maskOf(box, color))
        if (get().pages.some((item) => item.id === page.id)) {
          commit(patchPage(page.id, (item) => ({ ...item, overlays: [...item.overlays, ...masks] })))
        }
        return masks.map((mask) => mask.id)
      }
      const reading = readWords(page)
      if (reading.words) {
        const id = crypto.randomUUID()
        set({ settling: [...get().settling, { id, pageId: page.id, points }] })
        const boxes = await snapStroke(page, points, reading.words).catch(() => [strokeBox(page, points)])
        put(boxes)
        set({ settling: get().settling.filter((item) => item.id !== id) })
        return
      }
      // Not read yet: cover the rubbed area right away, then fit it to the text once it is known.
      const [rough] = put([strokeBox(page, points)])
      const words = await reading.done.catch(() => null)
      if (!words) return
      const boxes = await snapStroke(page, points, words).catch(() => null)
      const current = get().pages.find((item) => item.id === page.id)
      if (!boxes || current?.imageUrl !== page.imageUrl || !current.overlays.some((o) => o.id === rough)) return
      set({
        pages: patchPage(page.id, (item) => ({
          ...item,
          overlays: item.overlays.flatMap((o) => (o.id === rough ? boxes.map((box) => maskOf(box, color)) : [o]))
        }))
      })
    },

    removeOverlay: (id) => {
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
          setOcrProgressHandler((message) => set({ busy: `${message}${where}` }))
          const words = await readWords(page).done.catch(() => {
            unread += 1
            return []
          })
          // A partly masked number is still masked in full; only numbers already covered are skipped.
          const masks = makePiiMaskOverlays(words, kinds, page.width, page.height, get().maskColor).filter(
            (m) => !page.overlays.some((o) => o.type === 'erase' && o.x <= m.x + 1 && o.y <= m.y + 1 && o.x + o.width >= m.x + m.width - 1 && o.y + o.height >= m.y + m.height - 1)
          )
          found += masks.length
          next.push(masks.length ? { ...page, overlays: [...page.overlays, ...masks] } : page)
        }
        const first = next.findIndex((page, i) => page.overlays.length > get().pages[i].overlays.length)
        if (found) commit(next, first)
        set({
          toast: unread
            ? `${unread}쪽은 글자를 읽지 못했습니다. 가릴 곳에 직접 선을 그어 주세요.`
            : found
              ? `${found}곳을 가렸습니다. 빠진 곳이 없는지 확인해 주세요.`
              : '찾지 못했습니다. 가릴 곳에 직접 선을 그어 주세요.'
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
            overlays: item.overlays.map((o) => (isItem(o) ? turnItem(o, item) : { ...o, ...rotateBox(o, item.width, item.height, 'right') })),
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

    dismissOffer: (imageUrl) => set({ offers: get().offers.filter((url) => url !== imageUrl) }),

    applyScan: async (page, corners, look) => {
      if (get().busy) return
      get().dismissOffer(page.imageUrl)
      if (isWhole(corners) && look === 'none') {
        set({ toast: '바뀐 것이 없습니다.' })
        return
      }
      set({ busy: '보정하는 중', selected: null })
      try {
        while (get().settling.length) await new Promise((resolve) => setTimeout(resolve, 30))
        // Lets the message appear before the picture work keeps the screen busy.
        await new Promise((resolve) => setTimeout(resolve, 60))
        const next = await enhancePageImage(page.imageUrl, { filter: look, brightness: 0, contrast: 0, corners })
        const current = get().pages.find((item) => item.id === page.id)
        if (current?.imageUrl !== page.imageUrl) {
          URL.revokeObjectURL(next.url)
          return
        }
        const size = scannedSize(current, corners, next.width, next.height)
        commit(
          patchPage(page.id, (item) => ({
            ...item,
            // Not registered as a PDF page, so saving uses this picture and never the original page.
            imageUrl: next.url,
            ...size,
            overlays: carryOverlays(item, corners, size),
            ocrWords: undefined,
            ocrText: undefined,
            ocrSource: undefined,
            ocrRevision: undefined,
            ocrUserFixed: undefined
          }))
        )
        set({ toast: current.overlays.some((o) => o.type === 'erase') ? '보정했습니다. 가린 곳이 맞는지 확인해 주세요.' : '보정했습니다.' })
      } catch {
        set({ toast: '보정하지 못했습니다. 다시 시도해 주세요.' })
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

    makePdf: async (name, maxBytes, opts) => {
      if (get().busy) return null
      set({ busy: 'PDF를 만드는 중' })
      while (get().settling.length) await new Promise((resolve) => setTimeout(resolve, 30))
      try {
        const result = await pagesToPdf(get().pages.map(readyForPdf), (busy) => set({ busy }), {
          maxBytes,
          ...(opts?.password ? { password: opts.password } : {})
        })
        if (opts?.clearSourcePassword) {
          set({
            pages: get().pages.map((page) => (page.sourcePassword ? { ...page, sourcePassword: undefined } : page))
          })
        }
        const clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.pdf$/i, '').trim() || '서류'
        return {
          file: new File([result.data], `${clean}.pdf`, { type: 'application/pdf' }),
          withinLimit: result.withinLimit,
          encrypted: Boolean(opts?.password)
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
      set({ pages: [], history: [], index: 0, toast: null, selected: null, sheets: {}, offers: [] })
      forgetFiles()
      release([...pages, ...history.flat()])
    },

    setToast: (toast) => set({ toast })
  }
})
