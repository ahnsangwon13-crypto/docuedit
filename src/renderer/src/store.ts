import { create } from 'zustand'
import type { DocType, OpenDocument, Overlay, PageItem, Tool } from './types'
import { fileLabel, filesToPageGroups } from './lib/files'
import { recognizePage, setOcrProgressHandler } from './lib/ocr'
import { rotateBox, rotateImageUrl, type RotateDirection } from './lib/images'
import {
  fileStem,
  formatMb,
  pagesToImages,
  pagesToPdf,
  type ImageSaveFormat,
  type PdfExportResult
} from './lib/export'
import { findHits, type SearchHit } from './lib/search'

interface AppState {
  documents: OpenDocument[]
  activeDocId: string | null
  pages: PageItem[]
  selectedId: string | null
  selectedOverlayId: string | null
  tool: Tool
  status: string
  busy: boolean
  pendingSignature: string | null
  toast: string | null
  zoom: number
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  addFiles: (files: File[], opts?: { merge?: boolean; targetDocId?: string }) => Promise<void>
  selectDocument: (id: string) => void
  closeDocument: (id: string) => void
  selectPage: (id: string) => void
  selectAdjacentPage: (direction: -1 | 1) => void
  selectOverlay: (id: string | null) => void
  setTool: (tool: Tool) => void
  setPendingSignature: (dataUrl: string | null) => void
  reorder: (ids: string[]) => void
  deletePage: (id: string) => void
  rotatePage: (id: string, direction: RotateDirection) => Promise<void>
  setDocType: (id: string, docType: DocType) => void
  addOverlay: (pageId: string, overlay: Overlay) => void
  updateOverlay: (pageId: string, overlay: Overlay) => void
  removeOverlay: (pageId: string, overlayId: string) => void
  ensureOcr: (pageId: string) => Promise<PageItem | null>
  exportPdf: (opts?: { selectedOnly?: boolean }) => Promise<void>
  saveDocument: () => Promise<void>
  saveDocumentAs: () => Promise<void>
  exportPdfAll: () => Promise<void>
  exportImages: (opts?: { selectedOnly?: boolean; format?: ImageSaveFormat }) => Promise<void>
  setToast: (message: string | null) => void
  searchOpen: boolean
  searchQuery: string
  searchHits: SearchHit[]
  searchIndex: number
  openSearch: () => void
  closeSearch: () => void
  setSearchQuery: (query: string) => void
  runSearch: () => void
  nextHit: () => void
  prevHit: () => void
  canUndo: boolean
  undo: () => void
}

interface HistorySnapshot {
  pages: PageItem[]
  selectedId: string | null
  selectedOverlayId: string | null
}

const HISTORY_LIMIT = 40
const historyByDoc = new Map<string, HistorySnapshot[]>()
const historyKindByDoc = new Map<string, string | null>()

async function saveActiveDocument(
  get: () => AppState,
  apply: (patch: Partial<AppState>) => void,
  mode: 'save' | 'saveAs'
): Promise<void> {
  const state = get()
  const doc = state.documents.find((item) => item.id === state.activeDocId)
  if (!doc || doc.pages.length === 0 || state.busy) return
  const overwrite = mode === 'save' ? doc.savedPath : undefined
  const defaultName =
    doc.savedPath || (doc.name.toLowerCase().endsWith('.pdf') ? doc.name : `${fileStem(doc.name)}.pdf`)
  apply({ busy: true, status: 'PDF를 만드는 중' })
  try {
    const exported = await pagesToPdf(doc.pages, (status) => apply({ status }))
    const result = await window.api.savePdf(
      exported.data,
      defaultName,
      overwrite,
      mode === 'save' && overwrite ? undefined : '다른 이름으로 저장'
    )
    if (!result.saved || !result.path) return
    const savedPath = result.path
    apply({
      documents: get().documents.map((item) =>
        item.id === doc.id ? { ...item, savedPath, name: fileLabel(savedPath) } : item
      ),
      toast: pdfSavedToast(exported, mode === 'saveAs' ? '다른 이름으로 저장했습니다.' : '저장했습니다.')
    })
  } catch (error) {
    apply({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
  } finally {
    apply({ busy: false, status: '' })
  }
}

function pdfSavedToast(exported: PdfExportResult, ok: string): string {
  if (exported.withinLimit) return ok
  return `최소 설정으로도 20MB를 넘습니다 (${formatMb(exported.bytes)}). 가능한 한 작게 저장했습니다.`
}

function clonePages(pages: PageItem[]): PageItem[] {
  return pages.map((page) => ({
    ...page,
    overlays: page.overlays.map((overlay) => ({ ...overlay })),
    ocrWords: page.ocrWords?.map((word) => ({ ...word }))
  }))
}

function activePagesOf(documents: OpenDocument[], activeDocId: string | null): PageItem[] {
  return documents.find((doc) => doc.id === activeDocId)?.pages ?? []
}

function withMirroredPages(state: AppState, patch: Partial<AppState>): Partial<AppState> {
  const documents = patch.documents ?? state.documents
  const activeDocId = patch.activeDocId !== undefined ? patch.activeDocId : state.activeDocId
  return {
    ...patch,
    pages: activePagesOf(documents, activeDocId)
  }
}

function withSavedSelection(state: AppState): OpenDocument[] {
  if (!state.activeDocId) return state.documents
  return state.documents.map((doc) =>
    doc.id === state.activeDocId
      ? { ...doc, selectedId: state.selectedId, selectedOverlayId: state.selectedOverlayId }
      : doc
  )
}

function restoreSelection(doc: OpenDocument): Pick<AppState, 'selectedId' | 'selectedOverlayId'> {
  const selectedId =
    doc.selectedId && doc.pages.some((page) => page.id === doc.selectedId)
      ? doc.selectedId
      : (doc.pages[0]?.id ?? null)
  const selectedOverlayId =
    selectedId &&
    doc.selectedOverlayId &&
    doc.pages.some((page) => page.overlays.some((overlay) => overlay.id === doc.selectedOverlayId))
      ? doc.selectedOverlayId
      : null
  return { selectedId, selectedOverlayId }
}

function mapPage(documents: OpenDocument[], pageId: string, map: (page: PageItem) => PageItem): OpenDocument[] {
  return documents.map((doc) => {
    if (!doc.pages.some((page) => page.id === pageId)) return doc
    return {
      ...doc,
      pages: doc.pages.map((page) => (page.id === pageId ? map(page) : page))
    }
  })
}

function findPage(documents: OpenDocument[], pageId: string): PageItem | undefined {
  for (const doc of documents) {
    const page = doc.pages.find((item) => item.id === pageId)
    if (page) return page
  }
}

function replaceActivePages(state: AppState, pages: PageItem[]): OpenDocument[] {
  return state.documents.map((doc) => (doc.id === state.activeDocId ? { ...doc, pages } : doc))
}

function canUndoDoc(id: string | null): boolean {
  return Boolean(id && (historyByDoc.get(id)?.length ?? 0) > 0)
}

function keptImageUrls(): Set<string> {
  const urls = new Set<string>()
  for (const doc of useStore.getState().documents) {
    for (const page of doc.pages) urls.add(page.imageUrl)
  }
  for (const stack of historyByDoc.values()) {
    for (const snapshot of stack) {
      for (const page of snapshot.pages) urls.add(page.imageUrl)
    }
  }
  return urls
}

function revokeUnused(previous: PageItem[]): void {
  const keep = keptImageUrls()
  for (const page of previous) {
    if (!keep.has(page.imageUrl) && page.imageUrl.startsWith('blob:')) {
      URL.revokeObjectURL(page.imageUrl)
    }
  }
}

function mergeLiveOcr(restored: PageItem[], current: PageItem[]): PageItem[] {
  const live = new Map(current.map((page) => [page.id, page]))
  return restored.map((page) => {
    const now = live.get(page.id)
    if (now && now.imageUrl === page.imageUrl && now.ocrWords && !page.ocrWords) {
      return { ...page, ocrText: now.ocrText, ocrWords: now.ocrWords, ocrSource: now.ocrSource }
    }
    return page
  })
}

function pushHistory(kind: string, coalesce = false): void {
  const state = useStore.getState()
  const docId = state.activeDocId
  if (!docId) return
  const doc = state.documents.find((item) => item.id === docId)
  if (!doc) return
  const stack = historyByDoc.get(docId) ?? []
  if (coalesce && historyKindByDoc.get(docId) === kind && stack.length > 0) return
  stack.push({
    pages: clonePages(doc.pages),
    selectedId: state.selectedId,
    selectedOverlayId: state.selectedOverlayId
  })
  historyKindByDoc.set(docId, kind)
  historyByDoc.set(docId, stack)
  if (stack.length > HISTORY_LIMIT) {
    const dropped = stack.shift()
    if (dropped) revokeUnused(dropped.pages)
  }
  if (!state.canUndo) useStore.setState({ canUndo: true })
}

function dropDocHistory(id: string): HistorySnapshot[] {
  const stack = historyByDoc.get(id) ?? []
  historyByDoc.delete(id)
  historyKindByDoc.delete(id)
  return stack
}

const ocrInFlight = new Set<string>()
let ocrPumping = false
let searchTimer = 0

export const useStore = create<AppState>((set, get) => {
  const apply = (patch: Partial<AppState> | ((state: AppState) => Partial<AppState>)): void => {
    if (typeof patch === 'function') {
      set((state) => withMirroredPages(state, patch(state)))
      return
    }
    set((state) => withMirroredPages(state, patch))
  }

  return {
    documents: [],
    activeDocId: null,
    pages: [],
    selectedId: null,
    selectedOverlayId: null,
    tool: 'select',
    status: '',
    busy: false,
    pendingSignature: null,
    toast: null,
    zoom: 1,
    searchOpen: false,
    searchQuery: '',
    searchHits: [],
    searchIndex: 0,
    canUndo: false,

    zoomIn: () => set({ zoom: Math.min(4, Math.round(get().zoom * 1.25 * 100) / 100) }),
    zoomOut: () => set({ zoom: Math.max(0.25, Math.round((get().zoom / 1.25) * 100) / 100) }),
    resetZoom: () => set({ zoom: 1 }),

    addFiles: async (files, opts) => {
      if (files.length === 0) return
      set({ busy: true, status: '서류를 불러오는 중' })
      try {
        const { groups, skippedPassword } = await filesToPageGroups(files, (message) =>
          set({ status: message })
        )
        if (groups.length === 0) {
          set({
            toast: skippedPassword.length
              ? skippedPassword.length === 1
                ? `${skippedPassword[0]} 비밀번호 입력을 취소했습니다.`
                : '비밀번호 입력을 취소한 파일은 열지 않았습니다.'
              : '지원하는 파일(JPG, PNG, PDF)만 열 수 있습니다.'
          })
          return
        }
        const skippedToast = skippedPassword.length
          ? '일부 파일은 비밀번호 입력을 취소하여 건너뛰었습니다.'
          : undefined
        const incoming = groups.flatMap((group) => group.pages)
        const state = get()
        const documents = withSavedSelection(state)
        const target = opts?.targetDocId
          ? documents.find((doc) => doc.id === opts.targetDocId)
          : undefined

        if (target && incoming.length > 0) {
          if (state.activeDocId !== target.id) {
            apply({
              documents,
              activeDocId: target.id,
              ...restoreSelection(target),
              canUndo: canUndoDoc(target.id)
            })
          }
          pushHistory('add-files')
          const pages = [...target.pages, ...incoming]
          apply({
            documents: get().documents.map((doc) => (doc.id === target.id ? { ...doc, pages } : doc)),
            activeDocId: target.id,
            selectedId: incoming[0]?.id ?? get().selectedId,
            selectedOverlayId: null,
            toast: skippedToast ?? get().toast
          })
        } else if (opts?.merge && groups.length > 1) {
          const doc: OpenDocument = {
            id: crypto.randomUUID(),
            name: groups[0].name,
            pages: incoming,
            selectedId: incoming[0]?.id ?? null,
            selectedOverlayId: null
          }
          apply({
            documents: [...withSavedSelection(get()), doc],
            activeDocId: doc.id,
            selectedId: doc.selectedId,
            selectedOverlayId: null,
            canUndo: false,
            toast: skippedToast ?? get().toast
          })
        } else {
          const newDocs: OpenDocument[] = groups.map((group) => ({
            id: crypto.randomUUID(),
            name: group.name,
            pages: group.pages,
            selectedId: group.pages[0]?.id ?? null,
            selectedOverlayId: null,
            savedPath: group.savedPath
          }))
          const last = newDocs[newDocs.length - 1]
          apply({
            documents: [...withSavedSelection(get()), ...newDocs],
            activeDocId: last.id,
            selectedId: last.selectedId,
            selectedOverlayId: null,
            canUndo: false,
            toast: skippedToast ?? get().toast
          })
        }
        applySearch()
      } catch (error) {
        const message = error instanceof Error ? error.message : '파일을 열지 못했습니다.'
        set({ toast: message.includes('PDF') ? message : `파일을 열지 못했습니다. ${message}` })
      } finally {
        set({ busy: false, status: '' })
        void pumpBackgroundOcr()
      }
    },

    selectDocument: (id) => {
      const state = get()
      if (id === state.activeDocId) return
      const documents = withSavedSelection(state)
      const next = documents.find((doc) => doc.id === id)
      if (!next) return
      apply({
        documents,
        activeDocId: id,
        ...restoreSelection(next),
        canUndo: canUndoDoc(id)
      })
      applySearch()
      void pumpBackgroundOcr()
    },

    closeDocument: (id) => {
      const state = get()
      const index = state.documents.findIndex((doc) => doc.id === id)
      if (index < 0) return
      const closing = state.documents[index]
      const documents = withSavedSelection(state).filter((doc) => doc.id !== id)
      const stack = dropDocHistory(id)

      if (documents.length === 0) {
        apply({
          documents: [],
          activeDocId: null,
          selectedId: null,
          selectedOverlayId: null,
          canUndo: false,
          searchOpen: false,
          searchHits: [],
          searchIndex: 0
        })
      } else if (state.activeDocId === id) {
        const neighbor = documents[Math.min(index, documents.length - 1)]
        apply({
          documents,
          activeDocId: neighbor.id,
          ...restoreSelection(neighbor),
          canUndo: canUndoDoc(neighbor.id)
        })
      } else {
        apply({ documents })
      }

      revokeUnused([...closing.pages, ...stack.flatMap((snapshot) => snapshot.pages)])
      applySearch()
    },

    selectPage: (id) => {
      set({ selectedId: id, selectedOverlayId: null })
      void pumpBackgroundOcr()
    },
    selectAdjacentPage: (direction) => {
      const { pages, selectedId } = get()
      if (pages.length === 0) return
      const index = pages.findIndex((page) => page.id === selectedId)
      const current = index < 0 ? 0 : index
      const next = Math.min(pages.length - 1, Math.max(0, current + direction))
      const page = pages[next]
      if (!page || page.id === selectedId) return
      set({ selectedId: page.id, selectedOverlayId: null })
      void pumpBackgroundOcr()
    },
    selectOverlay: (id) => set({ selectedOverlayId: id }),
    setTool: (tool) => set({ tool, pendingSignature: tool === 'sign' ? get().pendingSignature : null }),
    setPendingSignature: (dataUrl) => set({ pendingSignature: dataUrl, tool: dataUrl ? 'sign' : get().tool }),
    setToast: (message) => set({ toast: message }),

    reorder: (ids) => {
      const current = get().pages.map((page) => page.id).join(',')
      if (current === ids.join(',')) return
      pushHistory('reorder')
      const map = new Map(get().pages.map((page) => [page.id, page]))
      apply((state) => ({
        documents: replaceActivePages(
          state,
          ids.map((id) => map.get(id)).filter((page): page is PageItem => Boolean(page))
        )
      }))
    },

    deletePage: (id) => {
      const state = get()
      const doc = state.documents.find((item) => item.id === state.activeDocId)
      if (!doc || !doc.pages.some((page) => page.id === id)) return
      if (doc.pages.length <= 1) {
        get().closeDocument(doc.id)
        return
      }
      pushHistory('delete-page')
      const pages = doc.pages.filter((page) => page.id !== id)
      const selectedId = state.selectedId === id ? (pages[0]?.id ?? null) : state.selectedId
      apply({
        documents: replaceActivePages(state, pages),
        selectedId,
        selectedOverlayId: null
      })
      applySearch()
    },

    rotatePage: async (id, direction) => {
      const page = findPage(get().documents, id)
      if (!page) return
      pushHistory(`rotate:${id}`)
      set({ busy: true, status: direction === 'left' ? '왼쪽으로 회전하는 중' : '오른쪽으로 회전하는 중' })
      try {
        const rotated = await rotateImageUrl(page.imageUrl, direction)
        const overlays = page.overlays.map((overlay) => ({
          ...overlay,
          ...rotateBox(overlay, page.width, page.height, direction)
        }))
        apply((state) => ({
          documents: mapPage(state.documents, id, (item) => ({
            ...item,
            imageUrl: rotated.url,
            width: page.height,
            height: page.width,
            overlays,
            ocrText: undefined,
            ocrWords: undefined,
            ocrSource: undefined
          }))
        }))
        applySearch()
        void pumpBackgroundOcr()
      } finally {
        set({ busy: false, status: '' })
      }
    },

    setDocType: (id, docType) => {
      const page = findPage(get().documents, id)
      if (!page || page.docType === docType) return
      pushHistory(`doc-type:${id}`)
      apply((state) => ({
        documents: mapPage(state.documents, id, (item) => ({ ...item, docType }))
      }))
    },

    addOverlay: (pageId, overlay) => {
      pushHistory('add-overlay')
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (page) => ({
          ...page,
          overlays: [...page.overlays, overlay]
        })),
        selectedOverlayId: overlay.id
      }))
      applySearch()
    },

    updateOverlay: (pageId, overlay) => {
      pushHistory(`overlay:${overlay.id}`, true)
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (page) => ({
          ...page,
          overlays: page.overlays.map((item) => (item.id === overlay.id ? overlay : item))
        }))
      }))
      applySearch()
    },

    removeOverlay: (pageId, overlayId) => {
      pushHistory('remove-overlay')
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (page) => ({
          ...page,
          overlays: page.overlays.filter((item) => item.id !== overlayId)
        })),
        selectedOverlayId: state.selectedOverlayId === overlayId ? null : state.selectedOverlayId
      }))
      applySearch()
    },

    ensureOcr: async (pageId) => {
      const page = findPage(get().documents, pageId)
      if (!page) return null
      if (ocrSettled(page)) return page
      void pumpBackgroundOcr()
      const deadline = Date.now() + 150_000
      while (Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 80))
        const latest = findPage(get().documents, pageId)
        if (!latest) return null
        if (ocrSettled(latest)) return latest
      }
      return findPage(get().documents, pageId) ?? null
    },

    exportPdf: async (opts) => {
      const { pages, selectedId } = get()
      const target = opts?.selectedOnly ? pages.filter((page) => page.id === selectedId) : pages
      if (target.length === 0) return
      set({ busy: true, status: 'PDF를 만드는 중' })
      try {
        const exported = await pagesToPdf(target, (status) => set({ status }))
        const defaultName = target.length === 1 ? `${fileStem(target[0].sourceName)}.pdf` : undefined
        const result = await window.api.savePdf(exported.data, defaultName)
        if (result.saved) set({ toast: pdfSavedToast(exported, 'PDF를 저장했습니다.') })
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    saveDocument: () => saveActiveDocument(get, apply, 'save'),

    saveDocumentAs: () => saveActiveDocument(get, apply, 'saveAs'),

    exportPdfAll: async () => {
      const { documents } = get()
      const target = documents.flatMap((doc) => doc.pages)
      if (target.length === 0) return
      set({ busy: true, status: 'PDF를 만드는 중' })
      try {
        const exported = await pagesToPdf(target, (status) => set({ status }))
        const result = await window.api.savePdf(exported.data, '합본.pdf')
        if (result.saved) set({ toast: pdfSavedToast(exported, '모든 탭을 합쳐 PDF를 저장했습니다.') })
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    exportImages: async (opts) => {
      const { pages, selectedId } = get()
      const format = opts?.format ?? 'jpeg'
      const target = opts?.selectedOnly ? pages.filter((page) => page.id === selectedId) : pages
      if (target.length === 0) return
      const label = format === 'png' ? 'PNG' : 'JPG'
      set({ busy: true, status: `${label}를 만드는 중` })
      try {
        const files = await pagesToImages(target, format)
        const defaultName =
          target.length === 1
            ? files[0]?.name
            : `${fileStem(target[0].sourceName)}.${format === 'png' ? 'png' : 'jpg'}`
        const result = await window.api.saveImages(files, defaultName)
        if (result.saved) {
          set({
            toast: target.length === 1 ? `${label}로 저장했습니다.` : `${label} ${target.length}장으로 저장했습니다.`
          })
        }
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    openSearch: () => {
      set({ searchOpen: true })
      applySearch()
    },
    closeSearch: () => set({ searchOpen: false, searchHits: [], searchIndex: 0 }),
    setSearchQuery: (query) => {
      set({ searchQuery: query })
      window.clearTimeout(searchTimer)
      searchTimer = window.setTimeout(() => applySearch(), 80)
    },

    runSearch: () => {
      applySearch()
    },

    nextHit: () => {
      const { searchHits, searchIndex } = get()
      if (searchHits.length === 0) return
      const next = (searchIndex + 1) % searchHits.length
      set({ searchIndex: next, selectedId: searchHits[next].pageId })
    },

    prevHit: () => {
      const { searchHits, searchIndex } = get()
      if (searchHits.length === 0) return
      const prev = (searchIndex - 1 + searchHits.length) % searchHits.length
      set({ searchIndex: prev, selectedId: searchHits[prev].pageId })
    },

    undo: () => {
      const { activeDocId, documents } = get()
      if (!activeDocId) {
        set({ canUndo: false })
        return
      }
      const stack = historyByDoc.get(activeDocId)
      const snapshot = stack?.pop()
      historyKindByDoc.set(activeDocId, null)
      if (!snapshot) {
        set({ canUndo: false })
        return
      }
      const currentDoc = documents.find((doc) => doc.id === activeDocId)
      const previous = currentDoc?.pages ?? []
      apply({
        documents: documents.map((doc) =>
          doc.id === activeDocId
            ? {
                ...doc,
                pages: mergeLiveOcr(snapshot.pages, previous),
                selectedId: snapshot.selectedId,
                selectedOverlayId: snapshot.selectedOverlayId
              }
            : doc
        ),
        selectedId: snapshot.selectedId,
        selectedOverlayId: snapshot.selectedOverlayId,
        canUndo: (stack?.length ?? 0) > 0
      })
      revokeUnused(previous)
      applySearch()
    }
  }
})

function applySearch(): void {
  const { searchOpen, searchQuery, pages, selectedId, searchHits, searchIndex } = useStore.getState()
  if (!searchOpen) return
  const query = searchQuery.trim()
  if (!query) {
    useStore.setState({ searchHits: [], searchIndex: 0 })
    return
  }
  const hits = findHits(pages, query)
  const current = searchHits[searchIndex]
  const nextIndex = current ? Math.max(0, hits.findIndex((hit) => hit.id === current.id)) : 0
  const first = hits[hits.length ? nextIndex : 0]
  useStore.setState({
    searchHits: hits,
    searchIndex: hits.length ? nextIndex : 0,
    selectedId: first?.pageId ?? selectedId
  })
}

function ocrSettled(page: PageItem): boolean {
  if (page.ocrWords === undefined || !page.ocrSource) return false
  return page.ocrSource === 'win' || page.ocrSource === 'tess'
}

function canReplaceOcr(page: PageItem, imageUrl: string): boolean {
  if (page.imageUrl !== imageUrl) return false
  if (page.ocrSource === 'win') return false
  if (page.ocrSource === 'tess' && page.ocrWords !== undefined) return false
  return true
}

async function pumpBackgroundOcr(): Promise<void> {
  if (ocrPumping) return
  ocrPumping = true
  try {
    while (true) {
      const { documents, selectedId } = useStore.getState()
      const pages = documents.flatMap((doc) => doc.pages)
      const needsOcr = (item: PageItem) => !ocrSettled(item) && !ocrInFlight.has(item.id)
      const selected = pages.find((item) => item.id === selectedId)
      const page = selected && needsOcr(selected) ? selected : pages.find(needsOcr)
      if (!page) break
      ocrInFlight.add(page.id)
      const imageUrl = page.imageUrl
      const selectedPage = page.id === selectedId
      setOcrProgressHandler((message) => {
        const state = useStore.getState()
        if (!state.busy) useStore.setState({ status: message })
      })
      if (!useStore.getState().busy) {
        useStore.setState({ status: '글자 인식 중' })
      }
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 0))
        const result = await recognizePage(imageUrl, { width: page.width, height: page.height })
        const current = findPage(useStore.getState().documents, page.id)
        if (current && canReplaceOcr(current, imageUrl)) {
          useStore.setState((state) =>
            withMirroredPages(state, {
              documents: mapPage(state.documents, page.id, (item) =>
                canReplaceOcr(item, imageUrl)
                  ? { ...item, ocrText: result.text, ocrWords: result.words, ocrSource: result.source }
                  : item
              )
            })
          )
          applySearch()
        }
      } catch (error) {
        const current = findPage(useStore.getState().documents, page.id)
        if (current && canReplaceOcr(current, imageUrl)) {
          useStore.setState((state) =>
            withMirroredPages(state, {
              documents: mapPage(state.documents, page.id, (item) =>
                canReplaceOcr(item, imageUrl)
                  ? { ...item, ocrText: '', ocrWords: [], ocrSource: 'tess' }
                  : item
              )
            })
          )
        }
        if (selectedPage && !useStore.getState().busy) {
          const message = error instanceof Error ? error.message : '글자를 인식하지 못했습니다.'
          useStore.setState({ toast: message })
        }
      } finally {
        ocrInFlight.delete(page.id)
        setOcrProgressHandler(null)
      }
    }
  } finally {
    ocrPumping = false
    const state = useStore.getState()
    if (!state.busy && state.status.startsWith('글자 인식')) {
      useStore.setState({ status: '' })
    }
  }
}
