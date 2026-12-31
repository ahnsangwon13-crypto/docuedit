import { create } from 'zustand'
import type {
  DocType,
  OcrWord,
  OpenDocument,
  Overlay,
  PageItem,
  PageNumberConfig,
  PdfOutlineItem,
  PiiKind,
  ShapeKind,
  SymbolKind,
  TextOverlay,
  Tool,
  WatermarkConfig
} from './types'
import { matchFont } from './lib/fontMatch'
import { matchedStyles, wordRuns } from './lib/textMatch'
import {
  fileLabel,
  filesToPageGroups,
  isPdfFile,
  openedToFiles,
  savedPdfPathOf,
  sourcePathOf,
  streamPdfPages,
  type PageGroup
} from './lib/files'
import { t } from './lib/i18n'
import { recordRecentFile, removeRecentFile } from './lib/recentFiles'
import { recognizePage, setOcrProgressHandler } from './lib/ocr'
import { cropImageUrl, rotateBox, rotateImageUrl, type RotateDirection } from './lib/images'
import { forgetPdfPage, registerRotatedPage } from './lib/pdfSource'
import { forgetThumbnail } from './lib/thumbs'
import {
  fileStem,
  formatMb,
  pagesToImages,
  pagesToPdf,
  pagesToPrintPages,
  splitPagesToPdfs,
  type ImageSaveFormat,
  type PdfExportResult,
  type PrintOrientation
} from './lib/export'
import { pagesToDocx } from './lib/wordExport'
import { joinWords, sortReadingOrder } from './lib/ocrSelect'
import { redactPlan } from './lib/redact'
import { scheduleRecoverySave } from './lib/recovery'
import { makePiiMaskOverlays, visibleWords, wordsInsideRects } from './lib/piiMask'
import { askRemovePdfPassword } from './lib/passwordUnlockPrompt'
import { findHits, type SearchHit } from './lib/search'
import { OCR_REVISION } from './lib/placeNames'
import { lastFontFamily, measureTextWidth, overlayBaseline, TEXT_LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from './lib/textMetrics'

export interface RedactRequest {
  pageId: string
  words: OcrWord[]
  nonce: number
}

/** Undo point taken when a 수정하기 edit starts; passing it back reverts the whole edit. */
export type RedactToken = object

interface AppState {
  documents: OpenDocument[]
  activeDocId: string | null
  pages: PageItem[]
  selectedId: string | null
  selectedOverlayId: string | null
  selectedOverlayIds: string[]
  tool: Tool
  status: string
  busy: boolean
  canCancelBusy: boolean
  cancelBusy: () => void
  pendingSignature: string | null
  toast: string | null
  zoom: number
  zoomIn: () => void
  zoomOut: () => void
  resetZoom: () => void
  addFiles: (files: File[], opts?: { merge?: boolean; targetDocId?: string }) => Promise<void>
  openRecentFile: (filePath: string) => Promise<void>
  selectDocument: (id: string) => void
  closeDocument: (id: string) => void
  selectPage: (id: string) => void
  selectAdjacentPage: (direction: -1 | 1) => void
  selectOverlay: (id: string | null, opts?: { toggle?: boolean }) => void
  setTool: (tool: Tool) => void
  setPendingSignature: (dataUrl: string | null) => void
  reorder: (ids: string[]) => void
  deletePage: (id: string) => void
  deletePages: (ids: string[]) => void
  duplicatePage: (id: string) => void
  rotatePage: (id: string, direction: RotateDirection) => Promise<void>
  rotatePages: (ids: string[], direction: RotateDirection) => Promise<void>
  cropPage: (id: string, box: { x: number; y: number; width: number; height: number }) => Promise<void>
  exportSelectedPagesPdf: (ids: string[]) => Promise<void>
  maskColor: '#111111' | '#ffffff'
  setMaskColor: (color: '#111111' | '#ffffff') => void
  symbolKind: SymbolKind
  setSymbolKind: (kind: SymbolKind) => void
  shapeKind: Exclude<ShapeKind, 'highlight'>
  setShapeKind: (kind: Exclude<ShapeKind, 'highlight'>) => void
  annotColor: string
  setAnnotColor: (color: string) => void
  highlightColor: string
  setHighlightColor: (color: string) => void
  strokeWidth: number
  setStrokeWidth: (width: number) => void
  piiKinds: PiiKind[]
  togglePiiKind: (kind: PiiKind) => void
  setWatermark: (config: WatermarkConfig | undefined, scope: 'current' | 'all') => void
  setPageNumbers: (config: PageNumberConfig | undefined) => void
  replacePageImage: (pageId: string, next: { url: string; width: number; height: number }, toastMsg?: string) => void
  maskPii: (opts?: { kinds?: PiiKind[]; scope?: 'current' | 'all'; color?: string }) => Promise<number>
  maskRrnNumbers: (opts?: { allPages?: boolean; color?: string }) => Promise<number>
  replaceAllSearchHits: (replacement: string) => Promise<number>
  copyPageText: () => Promise<string>
  restoreDocuments: (documents: OpenDocument[], activeDocId: string | null) => void
  setDocType: (id: string, docType: DocType) => void
  addOverlay: (pageId: string, overlay: Overlay) => void
  addOverlays: (pageId: string, overlays: Overlay[]) => void
  updateOverlay: (pageId: string, overlay: Overlay, historyKind?: string) => void
  removeOverlay: (pageId: string, overlayId: string) => void
  removeOverlays: (pageId: string, ids: string[]) => void
  moveOverlaysBy: (pageId: string, ids: string[], dx: number, dy: number, historyKind?: string) => void
  duplicateOverlay: (pageId: string, overlayId: string) => void
  bringOverlayToFront: (pageId: string, overlayId: string) => void
  sendOverlayToBack: (pageId: string, overlayId: string) => void
  /** Drops an untouched helper overlay without recording an undo step. */
  discardOverlay: (pageId: string, overlayId: string) => void
  /** One undo step for a whole 수정하기 edit: adds the overlays and drops the covered OCR words. */
  beginRedactEdit: (pageId: string, overlays: Overlay[], words: OcrWord[], selectId: string | null) => RedactToken | null
  /** Text changes inside a 수정하기 edit; the undo step was taken by beginRedactEdit. */
  updateOverlayQuiet: (pageId: string, overlay: Overlay) => void
  revertRedactEdit: (token: RedactToken) => void
  redactRequest: RedactRequest | null
  requestRedact: () => void
  clearRedactRequest: () => void
  ensureOcr: (pageId: string) => Promise<PageItem | null>
  exportPdf: (opts?: { selectedOnly?: boolean }) => Promise<void>
  exportPdfAdvanced: (opts: { maxBytes: number; password?: string }) => Promise<void>
  splitPdf: (groups: number[][]) => Promise<void>
  saveDocument: () => Promise<boolean>
  saveDocumentAs: () => Promise<boolean>
  exportPdfAll: () => Promise<void>
  exportImages: (opts?: { selectedOnly?: boolean; format?: ImageSaveFormat }) => Promise<void>
  exportDocx: (opts?: { selectedOnly?: boolean }) => Promise<void>
  printDocument: (opts?: {
    pageIndices?: number[]
    selectedOnly?: boolean
    options?: PrintOptions & { orientation?: PrintOrientation }
  }) => Promise<boolean>
  setToast: (message: string | null) => void
  searchOpen: boolean
  searchQuery: string
  searchHits: SearchHit[]
  searchIndex: number
  openSearch: () => void
  closeSearch: () => void
  setSearchQuery: (query: string) => void
  runSearch: () => void
  /** Applies a typed query that is still waiting on the debounce. True when it did. */
  flushSearch: () => boolean
  nextHit: () => void
  prevHit: () => void
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
}

interface HistorySnapshot {
  kind: string
  pages: PageItem[]
  pageNumbers?: PageNumberConfig
  selectedId: string | null
  selectedOverlayId: string | null
  selectedOverlayIds?: string[]
}

const HISTORY_LIMIT = 40
const historyByDoc = new Map<string, HistorySnapshot[]>()
const redoByDoc = new Map<string, HistorySnapshot[]>()
const historyKindByDoc = new Map<string, string | null>()
const redactDirty = new WeakMap<object, boolean>()
let activeOpenAbort: AbortController | null = null

function historyActionLabel(kind: string | undefined): string | null {
  if (!kind) return null
  if (kind === 'add-overlay' || kind === 'duplicate-overlay') return t('history.addOverlay')
  if (kind === 'remove-overlay') return t('history.removeOverlay')
  if (kind === 'reorder-overlay') return t('history.reorderOverlay')
  if (kind === 'redact-edit' || kind === 'replace-all') return t('history.replaceText')
  if (kind === 'mask-pii') return t('history.maskPii')
  if (kind === 'watermark') return t('history.watermark')
  if (kind === 'page-numbers') return t('history.pageNumbers')
  if (kind === 'reorder') return t('history.reorderPages')
  if (kind === 'delete-page' || kind === 'delete-pages') return t('history.deletePage')
  if (kind === 'duplicate-page') return t('history.duplicatePage')
  if (kind.startsWith('rotate')) return t('history.rotatePage')
  if (kind.startsWith('crop')) return t('history.cropPage')
  if (kind.startsWith('replace-image')) return t('history.scanEnhance')
  if (
    kind.startsWith('overlay:') ||
    kind.startsWith('nudge:') ||
    kind.startsWith('move:') ||
    kind.startsWith('drag:') ||
    kind.startsWith('color:')
  ) {
    return t('history.editOverlay')
  }
  return null
}

async function resolvePasswordForSave(
  pages: PageItem[],
  label: string,
  explicitPassword?: string
): Promise<{ proceed: boolean; password?: string; removed: boolean }> {
  const custom = explicitPassword?.trim()
  if (custom) return { proceed: true, password: custom, removed: false }
  const sourcePassword = pages.find((page) => Boolean(page.sourcePassword))?.sourcePassword
  if (!sourcePassword) return { proceed: true, password: undefined, removed: false }
  const choice = await askRemovePdfPassword(label)
  if (choice === null) return { proceed: false, password: undefined, removed: false }
  if (choice === 'keep') return { proceed: true, password: sourcePassword, removed: false }
  return { proceed: true, password: undefined, removed: true }
}

function clearDocumentSourcePassword(
  get: () => AppState,
  apply: (patch: Partial<AppState>) => void,
  docId: string
): void {
  apply({
    documents: get().documents.map((doc) =>
      doc.id === docId
        ? {
            ...doc,
            pages: doc.pages.map((page) =>
              page.sourcePassword ? { ...page, sourcePassword: undefined } : page
            )
          }
        : doc
    )
  })
}

async function saveActiveDocument(
  get: () => AppState,
  apply: (patch: Partial<AppState>) => void,
  mode: 'save' | 'saveAs'
): Promise<boolean> {
  const state = get()
  const doc = state.documents.find((item) => item.id === state.activeDocId)
  if (!doc || doc.pages.length === 0 || state.busy) return false
  const pwPlan = await resolvePasswordForSave(doc.pages, doc.name)
  if (!pwPlan.proceed) return false
  const overwrite = mode === 'save' ? doc.savedPath : undefined
  const defaultName =
    doc.savedPath || (doc.name.toLowerCase().endsWith('.pdf') ? doc.name : `${fileStem(doc.name)}.pdf`)
  apply({ busy: true, status: 'PDF를 만드는 중' })
  try {
    const exported = await pagesToPdf(doc.pages, (status) => apply({ status }), {
      pageNumbers: doc.pageNumbers,
      ...(pwPlan.password ? { password: pwPlan.password } : {})
    })
    const result = await window.api.savePdf(
      exported.data,
      defaultName,
      overwrite,
      mode === 'saveAs' ? '다른 이름으로 저장' : '저장'
    )
    if (!result.saved || !result.path) return false
    markSaved(get, apply, doc.id, result.path)
    if (pwPlan.removed) clearDocumentSourcePassword(get, apply, doc.id)
    const okMsg = pwPlan.removed
      ? '암호를 해제하여 저장했습니다.'
      : pwPlan.password
        ? '기존 암호를 유지하여 저장했습니다.'
        : mode === 'saveAs'
          ? '다른 이름으로 저장했습니다.'
          : '저장했습니다.'
    apply({ toast: pdfSavedToast(exported, okMsg) })
    return true
  } catch (error) {
    apply({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
    return false
  } finally {
    apply({ busy: false, status: '' })
  }
}

function markSaved(
  get: () => AppState,
  apply: (patch: Partial<AppState>) => void,
  docId: string,
  savedPath: string
): void {
  apply({
    documents: get().documents.map((item) =>
      item.id === docId ? { ...item, savedPath, name: fileLabel(savedPath), dirty: false } : item
    )
  })
  scheduleRecoverySave(useStore.getState)
}

function pdfSavedToast(exported: PdfExportResult, ok: string): string {
  if (exported.withinLimit) return ok
  return `최소 설정으로도 20MB를 넘습니다 (${formatMb(exported.bytes)}). 가능한 한 작게 저장했습니다.`
}

function clonePages(pages: PageItem[]): PageItem[] {
  return pages.map((page) => ({
    ...page,
    overlays: page.overlays.map((overlay) => ({ ...overlay })),
    watermark: page.watermark ? { ...page.watermark } : undefined,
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

function restoreSelection(
  doc: OpenDocument
): Pick<AppState, 'selectedId' | 'selectedOverlayId' | 'selectedOverlayIds'> {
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
  return { selectedId, selectedOverlayId, selectedOverlayIds: selectedOverlayId ? [selectedOverlayId] : [] }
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

function canRedoDoc(id: string | null): boolean {
  return Boolean(id && (redoByDoc.get(id)?.length ?? 0) > 0)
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
  for (const stack of redoByDoc.values()) {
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
      forgetThumbnail(page.imageUrl)
      forgetPdfPage(page.imageUrl)
    }
  }
}

function mergeLiveOcr(restored: PageItem[], current: PageItem[]): PageItem[] {
  const live = new Map(current.map((page) => [page.id, page]))
  return restored.map((page) => {
    const now = live.get(page.id)
    if (now && now.imageUrl === page.imageUrl && now.ocrWords && !page.ocrWords) {
      return {
        ...page,
        ocrText: now.ocrText,
        ocrWords: now.ocrWords,
        ocrSource: now.ocrSource,
        ocrRevision: now.ocrRevision,
        ocrUserFixed: now.ocrUserFixed
      }
    }
    return page
  })
}

function pushHistory(kind: string, coalesce = false): HistorySnapshot | null {
  const state = useStore.getState()
  const docId = state.activeDocId
  if (!docId) return null
  const doc = state.documents.find((item) => item.id === docId)
  if (!doc) return null
  if (!doc.dirty) {
    useStore.setState((s) =>
      withMirroredPages(s, {
        documents: s.documents.map((item) => (item.id === docId ? { ...item, dirty: true } : item))
      })
    )
  }
  const stack = historyByDoc.get(docId) ?? []
  if (coalesce && historyKindByDoc.get(docId) === kind && stack.length > 0) return stack[stack.length - 1]
  const snapshot: HistorySnapshot = {
    kind,
    pages: clonePages(doc.pages),
    pageNumbers: doc.pageNumbers ? { ...doc.pageNumbers } : undefined,
    selectedId: state.selectedId,
    selectedOverlayId: state.selectedOverlayId,
    selectedOverlayIds: [...state.selectedOverlayIds]
  }
  stack.push(snapshot)
  historyKindByDoc.set(docId, kind)
  historyByDoc.set(docId, stack)
  if (stack.length > HISTORY_LIMIT) {
    const dropped = stack.shift()
    if (dropped) revokeUnused(dropped.pages)
  }
  const clearedRedo = redoByDoc.get(docId)
  if (clearedRedo?.length) {
    redoByDoc.delete(docId)
    revokeUnused(clearedRedo.flatMap((item) => item.pages))
  }
  if (!state.canUndo || state.canRedo) useStore.setState({ canUndo: true, canRedo: false })
  scheduleRecoverySave(useStore.getState)
  return snapshot
}

function withoutWords(page: PageItem, words: OcrWord[]): PageItem {
  if (!page.ocrWords || words.length === 0) return page
  const dropped = (word: OcrWord): boolean =>
    words.some(
      (item) =>
        item.text === word.text &&
        item.x === word.x &&
        item.y === word.y &&
        item.width === word.width &&
        item.height === word.height
    )
  const ocrWords = page.ocrWords.filter((word) => !dropped(word))
  return { ...page, ocrWords, ocrText: ocrWords.map((word) => word.text).join(' '), ocrUserFixed: true }
}

function dropDocHistory(id: string): HistorySnapshot[] {
  const stack = [...(historyByDoc.get(id) ?? []), ...(redoByDoc.get(id) ?? [])]
  historyByDoc.delete(id)
  redoByDoc.delete(id)
  historyKindByDoc.delete(id)
  return stack
}

const ocrInFlight = new Set<string>()
let ocrPumping = false
let searchTimer = 0

/** Hits matched against the page image in one pass by 모두 바꾸기. */
const REPLACE_MATCH_BATCH = 4

/** A text box replacing `run`'s glyphs: on their baseline, from their left edge, covering them. */
function replacementOverlay(
  page: PageItem,
  run: OcrWord[],
  text: string,
  style: { fontFamily: string; bold: boolean; fontSize: number },
  inkColor: string | null
): TextOverlay {
  const { fontFamily, bold, fontSize } = style
  const baselineY = Math.max(...run.map((word) => word.y + word.height))
  const glyphLeft = Math.min(...run.map((word) => word.x))
  const glyphRight = Math.max(...run.map((word) => word.x + word.width))
  const y = Math.max(0, baselineY - overlayBaseline({ fontSize, fontFamily, bold }))
  const x = Math.max(0, Math.min(glyphLeft - TEXT_PAD_X, page.width - 8))
  const fitted = Math.ceil(measureTextWidth(text, fontSize, fontFamily, bold) + TEXT_PAD_X * 2 + Math.max(1.5, fontSize * 0.06))
  return {
    id: crypto.randomUUID(),
    type: 'text',
    x,
    y,
    width: Math.max(8, Math.min(page.width - x, Math.max(glyphRight - x + TEXT_PAD_X, fitted))),
    height: Math.max(baselineY - y + fontSize * 0.3, fontSize * TEXT_LINE_HEIGHT + TEXT_PAD_Y * 2 + 2),
    text,
    fontSize,
    fontFamily,
    bold,
    color: inkColor || '#111827',
    fillBg: false,
    fitWidth: true
  }
}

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
    selectedOverlayIds: [],
    tool: 'select',
    status: '',
    busy: false,
    canCancelBusy: false,
    cancelBusy: () => {
      if (!activeOpenAbort) return
      activeOpenAbort.abort()
      set({ status: t('busy.cancelling'), canCancelBusy: false })
    },
    pendingSignature: null,
    toast: null,
    zoom: 1,
    searchOpen: false,
    searchQuery: '',
    searchHits: [],
    searchIndex: 0,
    canUndo: false,
    canRedo: false,
    maskColor: '#111111',
    setMaskColor: (maskColor) => set({ maskColor }),
    symbolKind: 'check',
    setSymbolKind: (symbolKind) => set({ symbolKind }),
    shapeKind: 'rect',
    setShapeKind: (shapeKind) => set({ shapeKind }),
    annotColor: '#dc2626',
    setAnnotColor: (annotColor) => set({ annotColor }),
    highlightColor: '#fde047',
    setHighlightColor: (highlightColor) => set({ highlightColor }),
    strokeWidth: 3,
    setStrokeWidth: (strokeWidth) => set({ strokeWidth }),
    piiKinds: ['rrn'],
    togglePiiKind: (kind) =>
      set((state) => ({
        piiKinds: state.piiKinds.includes(kind)
          ? state.piiKinds.filter((item) => item !== kind)
          : [...state.piiKinds, kind]
      })),

    zoomIn: () => set({ zoom: Math.min(4, Math.round(get().zoom * 1.25 * 100) / 100) }),
    zoomOut: () => set({ zoom: Math.max(0.25, Math.round((get().zoom / 1.25) * 100) / 100) }),
    resetZoom: () => set({ zoom: 1 }),

    addFiles: async (files, opts) => {
      if (files.length === 0) return
      // Fast non-blocking open for a single PDF in a new tab: unlock the UI as soon as page 1 is ready
      // and append the remaining pages in the background.
      if (files.length === 1 && !opts?.targetDocId && !opts?.merge && isPdfFile(files[0])) {
        const file = files[0]
        const abort = new AbortController()
        activeOpenAbort = abort
        set({ busy: true, canCancelBusy: true, status: `${file.name} PDF를 읽는 중` })
        let docId: string | null = null
        let streamedOutline: PdfOutlineItem[] | undefined
        try {
          const result = await streamPdfPages(
            file,
            (message) => {
              if (!docId && !abort.signal.aborted) set({ status: message })
            },
            (page) => {
              if (abort.signal.aborted) {
                revokeUnused([page])
                return
              }
              if (!docId) {
                const srcPath = sourcePathOf(file)
                if (srcPath) recordRecentFile(srcPath, fileLabel(file.name))
                const doc: OpenDocument = {
                  id: crypto.randomUUID(),
                  name: fileLabel(file.name),
                  pages: [page],
                  selectedId: page.id,
                  selectedOverlayId: null,
                  savedPath: savedPdfPathOf(file),
                  ...(streamedOutline ? { outline: streamedOutline } : {})
                }
                docId = doc.id
                if (activeOpenAbort === abort) activeOpenAbort = null
                apply({
                  documents: [...withSavedSelection(get()), doc],
                  activeDocId: doc.id,
                  selectedId: page.id,
                  selectedOverlayId: null,
                  selectedOverlayIds: [],
                  canUndo: false,
                  canRedo: false,
                  busy: false,
                  canCancelBusy: false,
                  status: ''
                })
                applySearch()
                void pumpBackgroundOcr()
                return
              }
              const targetId = docId
              if (!get().documents.some((doc) => doc.id === targetId)) {
                abort.abort()
                revokeUnused([page])
                return
              }
              apply((state) => ({
                documents: state.documents.map((doc) =>
                  doc.id === targetId ? { ...doc, pages: [...doc.pages, page] } : doc
                )
              }))
              applySearch()
              void pumpBackgroundOcr()
            },
            abort.signal,
            (items) => {
              if (items.length === 0) return
              streamedOutline = items
              const targetId = docId
              if (!targetId) return
              apply((state) => ({
                documents: state.documents.map((doc) =>
                  doc.id === targetId ? { ...doc, outline: items } : doc
                )
              }))
            }
          )
          if (abort.signal.aborted) {
            if (!docId) set({ toast: t('busy.cancelled') })
            return
          }
          if (result.outline?.length && docId) {
            const targetId = docId
            apply((state) => ({
              documents: state.documents.map((doc) =>
                doc.id === targetId ? { ...doc, outline: result.outline } : doc
              )
            }))
          }
          if (result.skippedPassword) {
            set({ toast: `${file.name} 비밀번호 입력을 취소했습니다.` })
          }
        } catch (error) {
          if (abort.signal.aborted) {
            if (!docId) set({ toast: t('busy.cancelled') })
          } else {
            const message = error instanceof Error ? error.message : '파일을 열지 못했습니다.'
            set({ toast: message.includes('PDF') ? message : `파일을 열지 못했습니다. ${message}` })
          }
        } finally {
          if (activeOpenAbort === abort) activeOpenAbort = null
          if (!docId) set({ busy: false, canCancelBusy: false, status: '' })
          else if (get().canCancelBusy) set({ canCancelBusy: false })
          void pumpBackgroundOcr()
        }
        return
      }

      const abort = new AbortController()
      activeOpenAbort = abort
      set({ busy: true, canCancelBusy: true, status: '서류를 불러오는 중' })
      // A new tab shows each PDF's pages as they are read. Editing still waits for `busy` to clear, so
      // no history is taken against a half-read document.
      const previews = new Map<File, string>()
      const showPartial = (file: File, group: PageGroup): void => {
        if (abort.signal.aborted) return
        const id = previews.get(file)
        if (id) {
          apply((state) => ({
            documents: state.documents.map((doc) =>
              doc.id === id
                ? { ...doc, pages: group.pages, ...(group.outline ? { outline: group.outline } : {}) }
                : doc
            )
          }))
          return
        }
        const doc: OpenDocument = {
          id: crypto.randomUUID(),
          name: group.name,
          pages: group.pages,
          selectedId: group.pages[0]?.id ?? null,
          selectedOverlayId: null,
          ...(group.outline ? { outline: group.outline } : {})
        }
        previews.set(file, doc.id)
        apply({
          documents: [...withSavedSelection(get()), doc],
          activeDocId: doc.id,
          selectedId: doc.selectedId,
          selectedOverlayId: null,
          selectedOverlayIds: [],
          canUndo: false
        })
      }
      const dropPreviews = (): void => {
        if (previews.size === 0) return
        const ids = new Set(previews.values())
        const state = get()
        const dropped = state.documents.filter((doc) => ids.has(doc.id))
        const documents = withSavedSelection(state).filter((doc) => !ids.has(doc.id))
        const activeGone = state.activeDocId !== null && ids.has(state.activeDocId)
        const next = activeGone ? documents[documents.length - 1] : undefined
        apply({
          documents,
          ...(activeGone
            ? {
                activeDocId: next?.id ?? null,
                ...(next
                  ? restoreSelection(next)
                  : { selectedId: null, selectedOverlayId: null, selectedOverlayIds: [] }),
                canUndo: canUndoDoc(next?.id ?? null)
              }
            : {})
        })
        previews.clear()
        revokeUnused(dropped.flatMap((doc) => doc.pages))
      }
      try {
        const { groups, skippedPassword } = await filesToPageGroups(
          files,
          (message) => {
            if (!abort.signal.aborted) set({ status: message })
          },
          opts?.targetDocId || opts?.merge ? undefined : showPartial,
          abort.signal
        )
        if (abort.signal.aborted) {
          dropPreviews()
          revokeUnused(groups.flatMap((group) => group.pages))
          set({ toast: t('busy.cancelled') })
          return
        }
        if (groups.length === 0) {
          set({
            toast: skippedPassword.length
              ? skippedPassword.length === 1
                ? `${skippedPassword[0]} 비밀번호 입력을 취소했습니다.`
                : '비밀번호 입력을 취소한 파일은 열지 않았습니다.'
              : '지원하는 파일(JPG, PNG, PDF, Word)만 열 수 있습니다.'
          })
          return
        }
        for (const group of groups) {
          const srcPath = group.file ? sourcePathOf(group.file) : group.savedPath
          if (srcPath) recordRecentFile(srcPath, group.name)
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
            selectedOverlayIds: [],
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
            selectedOverlayIds: [],
            canUndo: false,
            toast: skippedToast ?? get().toast
          })
        } else {
          const newDocs: OpenDocument[] = groups.map((group) => ({
            id: (group.file && previews.get(group.file)) ?? crypto.randomUUID(),
            name: group.name,
            pages: group.pages,
            selectedId: group.pages[0]?.id ?? null,
            selectedOverlayId: null,
            savedPath: group.savedPath,
            ...(group.outline ? { outline: group.outline } : {})
          }))
          const last = newDocs[newDocs.length - 1]
          const previewIds = new Set(previews.values())
          previews.clear()
          apply({
            documents: [...withSavedSelection(get()).filter((doc) => !previewIds.has(doc.id)), ...newDocs],
            activeDocId: last.id,
            selectedId: last.selectedId,
            selectedOverlayId: null,
            selectedOverlayIds: [],
            canUndo: false,
            toast: skippedToast ?? get().toast
          })
        }
        applySearch()
      } catch (error) {
        dropPreviews()
        if (abort.signal.aborted) {
          set({ toast: t('busy.cancelled') })
        } else {
          const message = error instanceof Error ? error.message : '파일을 열지 못했습니다.'
          const keepMessage = message.includes('PDF') || message.includes('Word') || message.includes('.doc')
          set({ toast: keepMessage ? message : `파일을 열지 못했습니다. ${message}` })
        }
      } finally {
        if (activeOpenAbort === abort) activeOpenAbort = null
        set({ busy: false, canCancelBusy: false, status: '' })
        void pumpBackgroundOcr()
      }
    },

    openRecentFile: async (filePath) => {
      if (!filePath || get().busy) return
      try {
        const res = await window.api?.openRecentFile?.(filePath)
        if (!res?.ok || !res.file) {
          removeRecentFile(filePath)
          set({ toast: t(res?.missing ? 'recent.missing' : 'recent.openFailed') })
          return
        }
        const files = openedToFiles([res.file])
        await get().addFiles(files)
      } catch {
        set({ toast: t('recent.openFailed') })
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
        canUndo: canUndoDoc(id),
        canRedo: canRedoDoc(id)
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
          selectedOverlayIds: [],
          canUndo: false,
          canRedo: false,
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
          canUndo: canUndoDoc(neighbor.id),
          canRedo: canRedoDoc(neighbor.id)
        })
      } else {
        apply({ documents })
      }

      revokeUnused([...closing.pages, ...stack.flatMap((snapshot) => snapshot.pages)])
      applySearch()
      scheduleRecoverySave(useStore.getState)
    },

    selectPage: (id) => {
      set({ selectedId: id, selectedOverlayId: null, selectedOverlayIds: [] })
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
      set({ selectedId: page.id, selectedOverlayId: null, selectedOverlayIds: [] })
      void pumpBackgroundOcr()
    },
    selectOverlay: (id, opts) => {
      if (id === null) {
        set({ selectedOverlayId: null, selectedOverlayIds: [] })
        return
      }
      if (opts?.toggle) {
        const prev = get().selectedOverlayIds
        const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
        set({ selectedOverlayIds: next, selectedOverlayId: next[next.length - 1] ?? null })
        return
      }
      set({ selectedOverlayIds: [id], selectedOverlayId: id })
    },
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
        documents: replaceActivePages(get(), pages),
        selectedId,
        selectedOverlayId: null,
        selectedOverlayIds: []
      })
      applySearch()
    },

    duplicatePage: (id) => {
      const state = get()
      const doc = state.documents.find((item) => item.id === state.activeDocId)
      if (!doc) return
      const index = doc.pages.findIndex((page) => page.id === id)
      if (index < 0) return
      const target = doc.pages[index]
      pushHistory('duplicate-page')
      const clone: PageItem = {
        ...target,
        id: crypto.randomUUID(),
        overlays: target.overlays.map((overlay) => ({ ...overlay, id: crypto.randomUUID() })),
        watermark: target.watermark ? { ...target.watermark } : undefined,
        ocrWords: target.ocrWords?.map((word) => ({ ...word }))
      }
      const nextPages = [...doc.pages.slice(0, index + 1), clone, ...doc.pages.slice(index + 1)]
      apply({
        documents: replaceActivePages(get(), nextPages),
        selectedId: clone.id,
        selectedOverlayId: null,
        selectedOverlayIds: []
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
        registerRotatedPage(page.imageUrl, rotated.url, direction)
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
            ocrSource: undefined,
            ocrRevision: undefined,
            ocrUserFixed: undefined
          }))
        }))
        applySearch()
        void pumpBackgroundOcr()
      } finally {
        set({ busy: false, status: '' })
      }
    },

    deletePages: (ids) => {
      const target = new Set(ids)
      if (target.size === 0) return
      const state = get()
      const doc = state.documents.find((item) => item.id === state.activeDocId)
      if (!doc) return
      const kept = doc.pages.filter((page) => !target.has(page.id))
      if (kept.length === doc.pages.length) return
      if (kept.length === 0) {
        get().closeDocument(doc.id)
        return
      }
      pushHistory('delete-pages')
      const selectedId = state.selectedId && !target.has(state.selectedId) ? state.selectedId : kept[0].id
      apply({
        documents: replaceActivePages(get(), kept),
        selectedId,
        selectedOverlayId: null,
        selectedOverlayIds: [],
        toast: `${doc.pages.length - kept.length}장을 삭제했습니다.`
      })
      applySearch()
    },

    rotatePages: async (ids, direction) => {
      const target = new Set(ids)
      if (target.size === 0) return
      const state = get()
      const doc = state.documents.find((item) => item.id === state.activeDocId)
      if (!doc) return
      const matching = doc.pages.filter((page) => target.has(page.id))
      if (matching.length === 0) return
      pushHistory('rotate-pages')
      set({ busy: true, status: `${matching.length}장 회전하는 중` })
      try {
        const updated = new Map<string, PageItem>()
        for (const page of matching) {
          const rotated = await rotateImageUrl(page.imageUrl, direction)
          registerRotatedPage(page.imageUrl, rotated.url, direction)
          const overlays = page.overlays.map((overlay) => ({
            ...overlay,
            ...rotateBox(overlay, page.width, page.height, direction)
          }))
          updated.set(page.id, {
            ...page,
            imageUrl: rotated.url,
            width: page.height,
            height: page.width,
            overlays,
            ocrText: undefined,
            ocrWords: undefined,
            ocrSource: undefined,
            ocrRevision: undefined,
            ocrUserFixed: undefined
          })
        }
        apply((s) => ({
          documents: s.documents.map((d) =>
            d.id === doc.id ? { ...d, pages: d.pages.map((p) => updated.get(p.id) ?? p) } : d
          ),
          toast: `${matching.length}장을 회전했습니다.`
        }))
        applySearch()
        void pumpBackgroundOcr()
      } finally {
        set({ busy: false, status: '' })
      }
    },

    cropPage: async (id, box) => {
      const page = findPage(get().documents, id)
      if (!page) return
      const x = Math.max(0, Math.min(page.width - 20, box.x))
      const y = Math.max(0, Math.min(page.height - 20, box.y))
      const width = Math.max(20, Math.min(page.width - x, box.width))
      const height = Math.max(20, Math.min(page.height - y, box.height))
      pushHistory(`crop:${id}`)
      set({ busy: true, status: '여백을 자르는 중' })
      try {
        const cropped = await cropImageUrl(page.imageUrl, { x, y, width, height }, page.width, page.height)
        const overlays = page.overlays
          .map((overlay) => ({
            ...overlay,
            x: overlay.x - x,
            y: overlay.y - y
          }))
          .filter(
            (overlay) =>
              overlay.x + overlay.width > 2 &&
              overlay.y + overlay.height > 2 &&
              overlay.x < cropped.width - 2 &&
              overlay.y < cropped.height - 2
          )
        apply((state) => ({
          documents: mapPage(state.documents, id, (item) => ({
            ...item,
            imageUrl: cropped.url,
            width: cropped.width,
            height: cropped.height,
            overlays,
            ocrText: undefined,
            ocrWords: undefined,
            ocrSource: undefined,
            ocrRevision: undefined,
            ocrUserFixed: undefined
          })),
          tool: 'select',
          toast: '페이지를 잘랐습니다.'
        }))
        applySearch()
        void pumpBackgroundOcr()
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '자르기에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    exportSelectedPagesPdf: async (ids) => {
      const wanted = new Set(ids)
      const { pages, documents, activeDocId } = get()
      const target = pages.filter((page) => wanted.has(page.id))
      if (target.length === 0) return
      const activeDoc = documents.find((doc) => doc.id === activeDocId)
      const pwPlan = await resolvePasswordForSave(target, activeDoc?.name || target[0].sourceName)
      if (!pwPlan.proceed) return
      set({ busy: true, status: '선택한 페이지로 PDF를 만드는 중' })
      try {
        const exported = await pagesToPdf(target, (status) => set({ status }), {
          pageNumbers: activeDoc?.pageNumbers,
          ...(pwPlan.password ? { password: pwPlan.password } : {})
        })
        const defaultName = `${fileStem(target[0].sourceName)}-추출-${target.length}장.pdf`
        const result = await window.api.savePdf(exported.data, defaultName, undefined, '선택 페이지 PDF 추출')
        if (result.saved) set({ toast: pdfSavedToast(exported, `${target.length}장을 PDF로 추출했습니다.`) })
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '추출에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    setWatermark: (config, scope) => {
      const { activeDocId, selectedId } = get()
      if (!activeDocId) return
      pushHistory('watermark')
      const nextConfig = config ? { ...config } : undefined
      apply((state) => ({
        documents: state.documents.map((doc) =>
          doc.id === activeDocId
            ? {
                ...doc,
                pages: doc.pages.map((page) =>
                  scope === 'all' || page.id === selectedId
                    ? { ...page, watermark: nextConfig ? { ...nextConfig } : undefined }
                    : page
                )
              }
            : doc
        ),
        toast: nextConfig ? '워터마크를 적용했습니다.' : '워터마크를 제거했습니다.'
      }))
    },

    setPageNumbers: (config) => {
      const { activeDocId } = get()
      if (!activeDocId) return
      pushHistory('page-numbers')
      const nextConfig = config ? { ...config } : undefined
      apply((state) => ({
        documents: state.documents.map((doc) =>
          doc.id === activeDocId ? { ...doc, pageNumbers: nextConfig } : doc
        ),
        toast: nextConfig ? '페이지 번호를 적용했습니다.' : '페이지 번호를 제거했습니다.'
      }))
    },

    replacePageImage: (pageId, next, toastMsg) => {
      const page = findPage(get().documents, pageId)
      if (!page) return
      pushHistory(`replace-image:${pageId}`)
      forgetPdfPage(next.url)
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (item) => ({
          ...item,
          imageUrl: next.url,
          width: next.width,
          height: next.height,
          ocrText: undefined,
          ocrWords: undefined,
          ocrSource: undefined,
          ocrRevision: undefined,
          ocrUserFixed: undefined
        })),
        toast: toastMsg ?? '스캔 보정을 적용했습니다.'
      }))
      applySearch()
      void pumpBackgroundOcr()
    },

    maskPii: async (opts) => {
      const { pages, selectedId, maskColor, piiKinds } = get()
      const kinds = opts?.kinds ?? piiKinds
      if (kinds.length === 0) return 0
      const color = opts?.color ?? maskColor
      const scope = opts?.scope ?? 'current'
      const targetIds = scope === 'all' ? pages.map((page) => page.id) : selectedId ? [selectedId] : []
      if (targetIds.length === 0) return 0
      const rrnOnly = kinds.length === 1 && kinds[0] === 'rrn'
      set({ busy: true, status: rrnOnly ? '주민등록번호를 찾는 중' : '개인정보를 찾는 중' })
      try {
        const additions = new Map<string, Overlay[]>()
        let totalCount = 0
        for (const pageId of targetIds) {
          const ready = await get().ensureOcr(pageId)
          if (!ready?.ocrWords?.length) continue
          const masks = makePiiMaskOverlays(ready.ocrWords, kinds, ready.width, ready.height, color)
          if (masks.length > 0) {
            additions.set(pageId, masks)
            totalCount += masks.length
          }
        }
        if (totalCount === 0) {
          set({
            toast: rrnOnly ? '가릴 주민등록번호를 찾지 못했습니다.' : '가릴 개인정보를 찾지 못했습니다.'
          })
          return 0
        }
        pushHistory('mask-pii')
        apply((state) => ({
          documents: state.documents.map((doc) =>
            doc.id === state.activeDocId
              ? {
                  ...doc,
                  pages: doc.pages.map((page) => {
                    const extra = additions.get(page.id)
                    if (!extra) return page
                    const covered = page.ocrWords?.length ? wordsInsideRects(page.ocrWords, extra) : []
                    const stripped = covered.length > 0 ? withoutWords(page, covered) : page
                    return { ...stripped, overlays: [...stripped.overlays, ...extra] }
                  })
                }
              : doc
          ),
          toast: rrnOnly
            ? `주민등록번호 뒷자리 ${totalCount}건을 가렸습니다.`
            : `개인정보 ${totalCount}건을 가렸습니다.`
        }))
        applySearch()
        return totalCount
      } finally {
        set({ busy: false, status: '' })
      }
    },

    maskRrnNumbers: async (opts) => {
      return get().maskPii({
        kinds: ['rrn'],
        scope: opts?.allPages ? 'all' : 'current',
        color: opts?.color
      })
    },

    replaceAllSearchHits: async (replacement) => {
      get().flushSearch()
      const { searchHits, pages } = get()
      const editable = searchHits.filter((hit) => hit.words.length > 0)
      if (editable.length === 0) {
        set({ toast: '바꿀 수 있는 인식 글자가 없습니다.' })
        return 0
      }
      set({ busy: true, status: `${editable.length}건 일괄 수정 중` })
      try {
        const byPage = new Map<string, { overlays: Overlay[]; droppedWords: OcrWord[] }>()
        const pageMap = new Map(pages.map((p) => [p.id, p]))
        const fontFamily = lastFontFamily()
        const trimmed = replacement.trim()
        // Each replacement sits on the first run of its hit, in the font, weight and size matched from the
        // original glyphs exactly like 수정하기 (several hits of a page share one matching pass per batch).
        const pending = new Map<string, { run: OcrWord[]; inkColor: string | null }[]>()
        for (const hit of editable) {
          const page = pageMap.get(hit.pageId)
          if (!page) continue
          const plan = await redactPlan(page, hit.words)
          const bucket = byPage.get(page.id) ?? { overlays: [], droppedWords: [] }
          bucket.overlays.push(...plan.erases)
          bucket.droppedWords.push(...hit.words)
          byPage.set(page.id, bucket)
          if (trimmed) pending.set(page.id, [...(pending.get(page.id) ?? []), { run: wordRuns(hit.words)[0], inkColor: plan.inkColor }])
        }
        for (const [pageId, items] of pending) {
          const page = pageMap.get(pageId)
          const bucket = byPage.get(pageId)
          if (!page || !bucket) continue
          // Group by similar glyph height so a title hit and a body hit don't share one font/weight decision.
          const groups: { height: number; list: typeof items }[] = []
          for (const item of items) {
            const h = Math.max(1, ...item.run.map((w) => w.height))
            const group = groups.find((g) => Math.abs(g.height - h) <= g.height * 0.15)
            if (group) group.list.push(item)
            else groups.push({ height: h, list: [item] })
          }
          for (const group of groups) {
            for (let start = 0; start < group.list.length; start += REPLACE_MATCH_BATCH) {
              const batch = group.list.slice(start, start + REPLACE_MATCH_BATCH)
              const runs = batch.map((item) => item.run)
              const match = await matchFont(page, runs, fontFamily).catch(() => null)
              const styles = matchedStyles(page, runs, match, fontFamily)
              batch.forEach((item, index) => {
                bucket.overlays.push(replacementOverlay(page, item.run, trimmed, styles[index], item.inkColor))
              })
            }
          }
        }
        if (byPage.size === 0) return 0
        pushHistory('replace-all')
        apply((state) => ({
          documents: state.documents.map((doc) =>
            doc.id === state.activeDocId
              ? {
                  ...doc,
                  pages: doc.pages.map((page) => {
                    const patch = byPage.get(page.id)
                    if (!patch) return page
                    const next = withoutWords(page, patch.droppedWords)
                    return { ...next, overlays: [...next.overlays, ...patch.overlays] }
                  })
                }
              : doc
          ),
          toast: replacement.trim()
            ? `${editable.length}건을 '${replacement.trim()}'(으)로 바꿨습니다.`
            : `${editable.length}건을 모두 지웠습니다.`
        }))
        applySearch()
        return editable.length
      } finally {
        set({ busy: false, status: '' })
      }
    },

    copyPageText: async () => {
      const { selectedId } = get()
      if (!selectedId) return ''
      const ready = await get().ensureOcr(selectedId)
      if (!ready?.ocrWords?.length) {
        set({ toast: '이 페이지에 복사할 인식 글자가 없습니다.' })
        return ''
      }
      const text = joinWords(sortReadingOrder(visibleWords(ready)))
      if (!text.trim()) {
        set({ toast: '이 페이지에 복사할 인식 글자가 없습니다.' })
        return ''
      }
      window.api?.writeClipboard?.(text)
      void navigator.clipboard?.writeText(text).catch(() => undefined)
      set({ toast: `페이지 전체 글자(${text.replace(/\s+/g, '').length}자)를 복사했습니다.` })
      return text
    },

    restoreDocuments: (restored, activeDocId) => {
      if (restored.length === 0) return
      const picked = restored.find((d) => d.id === activeDocId) ?? restored[restored.length - 1]
      apply({
        documents: [...withSavedSelection(get()), ...restored],
        activeDocId: picked.id,
        ...restoreSelection(picked),
        canUndo: false,
        canRedo: false,
        toast: `${restored.length}개 문서를 복구했습니다.`
      })
      applySearch()
      void pumpBackgroundOcr()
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
      get().addOverlays(pageId, [overlay])
    },

    addOverlays: (pageId, overlays) => {
      if (overlays.length === 0) return
      pushHistory('add-overlay')
      const last = overlays[overlays.length - 1]
      const maskRects = overlays.filter((overlay) => overlay.type === 'erase' && overlay.mask)
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (page) => {
          const covered = maskRects.length && page.ocrWords?.length ? wordsInsideRects(page.ocrWords, maskRects) : []
          const nextPage = covered.length > 0 ? withoutWords(page, covered) : page
          return {
            ...nextPage,
            overlays: [...nextPage.overlays, ...overlays]
          }
        }),
        selectedOverlayId: last.id,
        selectedOverlayIds: [last.id]
      }))
      applySearch()
    },

    beginRedactEdit: (pageId, overlays, words, selectId) => {
      const wasDirty = Boolean(get().documents.find((doc) => doc.id === get().activeDocId)?.dirty)
      const token = pushHistory('redact-edit')
      if (token) redactDirty.set(token, wasDirty)
      apply((state) => {
        const nextSel = selectId ?? state.selectedOverlayId
        return {
          documents: mapPage(state.documents, pageId, (page) =>
            withoutWords({ ...page, overlays: [...page.overlays, ...overlays] }, words)
          ),
          selectedOverlayId: nextSel,
          selectedOverlayIds: nextSel ? [nextSel] : []
        }
      })
      applySearch()
      return token
    },

    updateOverlayQuiet: (pageId, overlay) => {
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (page) => ({
          ...page,
          overlays: page.overlays.map((item) => (item.id === overlay.id ? overlay : item))
        }))
      }))
      applySearch()
    },

    revertRedactEdit: (token) => {
      const { activeDocId, toast: prevToast } = get()
      const stack = activeDocId ? historyByDoc.get(activeDocId) : undefined
      if (!stack?.includes(token as HistorySnapshot)) return
      while (stack.includes(token as HistorySnapshot)) get().undo()
      set({ toast: prevToast })
      if (redactDirty.get(token) === false) {
        apply((state) => ({
          documents: state.documents.map((doc) => (doc.id === activeDocId ? { ...doc, dirty: false } : doc))
        }))
      }
    },

    redactRequest: null,
    requestRedact: () => {
      const { searchHits, searchIndex } = get()
      const hit = searchHits[searchIndex]
      if (!hit) return
      if (hit.words.length === 0) {
        set({ toast: '인식된 글자가 아닌 텍스트 상자입니다. 상자를 직접 고치세요.' })
        return
      }
      set({
        tool: 'redact',
        pendingSignature: null,
        selectedId: hit.pageId,
        selectedOverlayId: null,
        selectedOverlayIds: [],
        redactRequest: { pageId: hit.pageId, words: hit.words, nonce: Date.now() }
      })
    },
    clearRedactRequest: () => set({ redactRequest: null }),

    discardOverlay: (pageId, overlayId) => {
      apply((state) => {
        const remaining = state.selectedOverlayIds.filter((item) => item !== overlayId)
        return {
          documents: mapPage(state.documents, pageId, (page) => ({
            ...page,
            overlays: page.overlays.filter((item) => item.id !== overlayId)
          })),
          selectedOverlayIds: remaining,
          selectedOverlayId: remaining[remaining.length - 1] ?? null
        }
      })
    },

    updateOverlay: (pageId, overlay, historyKind) => {
      pushHistory(historyKind ?? `overlay:${overlay.id}`, true)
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
      apply((state) => {
        const remaining = state.selectedOverlayIds.filter((item) => item !== overlayId)
        return {
          documents: mapPage(state.documents, pageId, (page) => ({
            ...page,
            overlays: page.overlays.filter((item) => item.id !== overlayId)
          })),
          selectedOverlayIds: remaining,
          selectedOverlayId: remaining[remaining.length - 1] ?? null
        }
      })
      applySearch()
    },

    removeOverlays: (pageId, ids) => {
      const target = new Set(ids)
      if (target.size === 0) return
      const page = findPage(get().documents, pageId)
      if (!page || !page.overlays.some((item) => target.has(item.id))) return
      pushHistory('remove-overlay')
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (item) => ({
          ...item,
          overlays: item.overlays.filter((overlay) => !target.has(overlay.id))
        })),
        selectedOverlayId: null,
        selectedOverlayIds: []
      }))
      applySearch()
    },

    moveOverlaysBy: (pageId, ids, dx, dy, historyKind) => {
      if (ids.length === 0 || (dx === 0 && dy === 0)) return
      const page = findPage(get().documents, pageId)
      if (!page) return
      const target = new Set(ids)
      let changed = false
      const nextOverlays = page.overlays.map((overlay) => {
        if (!target.has(overlay.id)) return overlay
        const nx = Math.max(0, Math.min(overlay.x + dx, Math.max(0, page.width - overlay.width)))
        const ny = Math.max(0, Math.min(overlay.y + dy, Math.max(0, page.height - overlay.height)))
        if (nx !== overlay.x || ny !== overlay.y) {
          changed = true
          return { ...overlay, x: nx, y: ny }
        }
        return overlay
      })
      if (!changed) return
      pushHistory(historyKind ?? `move:${[...target].sort().join(',')}`, true)
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (item) => ({
          ...item,
          overlays: nextOverlays
        }))
      }))
      applySearch()
    },

    duplicateOverlay: (pageId, overlayId) => {
      const page = findPage(get().documents, pageId)
      const overlay = page?.overlays.find((item) => item.id === overlayId)
      if (!page || !overlay) return
      pushHistory('duplicate-overlay')
      const x = Math.max(0, Math.min(overlay.x + 16, Math.max(0, page.width - overlay.width)))
      const y = Math.max(0, Math.min(overlay.y + 16, Math.max(0, page.height - overlay.height)))
      const clone: Overlay = { ...overlay, id: crypto.randomUUID(), x, y }
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (item) => ({
          ...item,
          overlays: [...item.overlays, clone]
        })),
        selectedOverlayId: clone.id,
        selectedOverlayIds: [clone.id]
      }))
      applySearch()
    },

    bringOverlayToFront: (pageId, overlayId) => {
      const page = findPage(get().documents, pageId)
      if (!page) return
      const idx = page.overlays.findIndex((item) => item.id === overlayId)
      if (idx < 0 || idx === page.overlays.length - 1) return
      pushHistory('reorder-overlay')
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (item) => {
          const i = item.overlays.findIndex((ov) => ov.id === overlayId)
          if (i < 0 || i === item.overlays.length - 1) return item
          const picked = item.overlays[i]
          return {
            ...item,
            overlays: [...item.overlays.slice(0, i), ...item.overlays.slice(i + 1), picked]
          }
        })
      }))
    },

    sendOverlayToBack: (pageId, overlayId) => {
      const page = findPage(get().documents, pageId)
      if (!page) return
      const idx = page.overlays.findIndex((item) => item.id === overlayId)
      if (idx <= 0) return
      pushHistory('reorder-overlay')
      apply((state) => ({
        documents: mapPage(state.documents, pageId, (item) => {
          const i = item.overlays.findIndex((ov) => ov.id === overlayId)
          if (i <= 0) return item
          const picked = item.overlays[i]
          return {
            ...item,
            overlays: [picked, ...item.overlays.slice(0, i), ...item.overlays.slice(i + 1)]
          }
        })
      }))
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
      const { pages, selectedId, activeDocId, documents } = get()
      const target = opts?.selectedOnly ? pages.filter((page) => page.id === selectedId) : pages
      if (target.length === 0) return
      const activeDoc = documents.find((doc) => doc.id === activeDocId)
      const wholeDoc = !opts?.selectedOnly && activeDocId
      const pwPlan = await resolvePasswordForSave(target, activeDoc?.name || target[0].sourceName)
      if (!pwPlan.proceed) return
      set({ busy: true, status: 'PDF를 만드는 중' })
      try {
        const exported = await pagesToPdf(target, (status) => set({ status }), {
          pageNumbers: activeDoc?.pageNumbers,
          ...(pwPlan.password ? { password: pwPlan.password } : {})
        })
        const defaultName = target.length === 1 ? `${fileStem(target[0].sourceName)}.pdf` : undefined
        const result = await window.api.savePdf(exported.data, defaultName)
        if (result.saved && wholeDoc && result.path) {
          markSaved(get, apply, wholeDoc, result.path)
          if (pwPlan.removed) clearDocumentSourcePassword(get, apply, wholeDoc)
        }
        if (result.saved) {
          const okMsg = pwPlan.removed
            ? '암호를 해제하여 PDF를 저장했습니다.'
            : pwPlan.password
              ? '기존 암호를 유지하여 PDF를 저장했습니다.'
              : 'PDF를 저장했습니다.'
          set({ toast: pdfSavedToast(exported, okMsg) })
        }
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    exportPdfAdvanced: async (opts) => {
      const { documents, activeDocId, busy } = get()
      const doc = documents.find((item) => item.id === activeDocId)
      if (!doc || doc.pages.length === 0 || busy) return
      const pwPlan = await resolvePasswordForSave(doc.pages, doc.name, opts.password)
      if (!pwPlan.proceed) return
      set({ busy: true, status: 'PDF를 만드는 중' })
      try {
        const exported = await pagesToPdf(doc.pages, (status) => set({ status }), {
          maxBytes: opts.maxBytes,
          password: pwPlan.password,
          pageNumbers: doc.pageNumbers
        })
        const defaultName = `${fileStem(doc.name)}.pdf`
        const result = await window.api.savePdf(exported.data, defaultName, undefined, 'PDF 저장')
        if (result.saved) {
          if (pwPlan.removed) clearDocumentSourcePassword(get, apply, doc.id)
          const okMsg = opts.password?.trim()
            ? '비밀번호가 설정된 PDF를 저장했습니다.'
            : pwPlan.removed
              ? '암호를 해제하여 PDF를 저장했습니다.'
              : pwPlan.password
                ? '기존 암호를 유지하여 PDF를 저장했습니다.'
                : 'PDF를 저장했습니다.'
          const toast =
            exported.withinLimit || !Number.isFinite(opts.maxBytes)
              ? okMsg
              : `최소 설정으로도 ${formatMb(opts.maxBytes)}를 넘습니다 (${formatMb(exported.bytes)}). 가능한 한 작게 저장했습니다.`
          set({ toast })
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '저장에 실패했습니다.'
        set({ toast: message })
        throw error
      } finally {
        set({ busy: false, status: '' })
      }
    },

    splitPdf: async (groups) => {
      const { documents, activeDocId, busy } = get()
      const doc = documents.find((item) => item.id === activeDocId)
      if (!doc || doc.pages.length === 0 || groups.length === 0 || busy) return
      if (!window.api?.savePdfFiles) {
        const err = new Error('PDF 분할 저장 기능을 사용할 수 없습니다.')
        set({ toast: err.message })
        throw err
      }
      const pwPlan = await resolvePasswordForSave(doc.pages, doc.name)
      if (!pwPlan.proceed) return
      set({ busy: true, status: 'PDF 분할 중' })
      try {
        const files = await splitPagesToPdfs(
          doc.pages,
          groups,
          fileStem(doc.name),
          (status) => set({ status }),
          doc.pageNumbers,
          pwPlan.password
        )
        const result = await window.api.savePdfFiles(files, fileStem(doc.name))
        if (result.saved) {
          const count = result.count ?? files.length
          set({ toast: `PDF ${count}개 파일로 분할 저장했습니다.` })
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'PDF 분할 저장에 실패했습니다.'
        set({ toast: message })
        throw error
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
      const pwPlan = await resolvePasswordForSave(target, '합본.pdf')
      if (!pwPlan.proceed) return
      set({ busy: true, status: 'PDF를 만드는 중' })
      try {
        const exported = await pagesToPdf(target, (status) => set({ status }), {
          ...(pwPlan.password ? { password: pwPlan.password } : {})
        })
        const result = await window.api.savePdf(exported.data, '합본.pdf')
        if (result.saved) set({ toast: pdfSavedToast(exported, '모든 탭을 합쳐 PDF를 저장했습니다.') })
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '저장에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    exportImages: async (opts) => {
      const { pages, selectedId, documents, activeDocId } = get()
      const format = opts?.format ?? 'jpeg'
      const target = opts?.selectedOnly ? pages.filter((page) => page.id === selectedId) : pages
      if (target.length === 0) return
      const activeDoc = documents.find((doc) => doc.id === activeDocId)
      const label = format === 'png' ? 'PNG' : 'JPG'
      set({ busy: true, status: `${label}를 만드는 중` })
      try {
        const files = await pagesToImages(target, format, activeDoc?.pageNumbers)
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

    exportDocx: async (opts) => {
      const { pages, selectedId, documents, activeDocId, busy } = get()
      if (busy) return
      const target = opts?.selectedOnly ? pages.filter((page) => page.id === selectedId) : pages
      if (target.length === 0) return
      const activeDoc = documents.find((item) => item.id === activeDocId)
      set({ busy: true, status: 'Word 문서를 준비하는 중' })
      try {
        const readyPages: PageItem[] = []
        for (let i = 0; i < target.length; i += 1) {
          const item = target[i]
          if (item.ocrWords === undefined) {
            set({
              status:
                target.length > 1
                  ? `글자 인식 중 (${i + 1}/${target.length})`
                  : '글자 인식 중'
            })
            const recognized = await get().ensureOcr(item.id)
            readyPages.push(recognized ?? item)
          } else {
            readyPages.push(item)
          }
        }
        const docxData = await pagesToDocx(readyPages, (status) => set({ status }))
        const baseName = opts?.selectedOnly
          ? fileStem(target[0].sourceName)
          : fileStem(activeDoc?.name || target[0].sourceName)
        const result = await window.api.saveDocx(docxData, `${baseName}.docx`)
        if (result.saved) {
          set({ toast: 'Word(.docx)로 저장했습니다.' })
        }
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : 'Word 저장에 실패했습니다.' })
      } finally {
        set({ busy: false, status: '' })
      }
    },

    printDocument: async (opts) => {
      const { pages, selectedId, documents, activeDocId, busy } = get()
      if (busy || pages.length === 0) return false
      const target = opts?.pageIndices
        ? opts.pageIndices.map((index) => pages[index]).filter((page): page is PageItem => Boolean(page))
        : opts?.selectedOnly
          ? pages.filter((page) => page.id === selectedId)
          : pages
      if (target.length === 0) return false
      const doc = documents.find((item) => item.id === activeDocId)
      const printPages = window.api?.printPages
      if (!printPages) return false
      const { orientation, ...printOptions } = opts?.options ?? {}
      set({ busy: true, status: '인쇄 준비 중' })
      try {
        const prepared = await pagesToPrintPages(
          target,
          (status) => set({ status }),
          orientation ?? 'auto',
          doc?.pageNumbers
        )
        set({ status: printOptions.useSystemDialog ? '인쇄 창을 여는 중' : '인쇄하는 중' })
        const result = await printPages(prepared, doc ? fileStem(doc.name) : 'DocuEdit', printOptions)
        if (result.printed) {
          set({ toast: '인쇄를 시작했습니다.' })
          return true
        }
        if (!result.cancelled && result.error) {
          set({ toast: `인쇄에 실패했습니다. ${result.error}` })
        }
        return false
      } catch (error) {
        set({ toast: error instanceof Error ? error.message : '인쇄에 실패했습니다.' })
        return false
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
      searchTimer = window.setTimeout(() => {
        searchTimer = 0
        applySearch()
      }, 80)
    },

    runSearch: () => {
      window.clearTimeout(searchTimer)
      searchTimer = 0
      applySearch()
    },

    flushSearch: () => {
      if (!searchTimer) return false
      get().runSearch()
      return true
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
      const { activeDocId, documents, selectedId, selectedOverlayId, selectedOverlayIds } = get()
      if (!activeDocId) {
        set({ canUndo: false, canRedo: false })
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
      if (currentDoc) {
        const redoStack = redoByDoc.get(activeDocId) ?? []
        redoStack.push({
          kind: snapshot.kind,
          pages: clonePages(previous),
          pageNumbers: currentDoc.pageNumbers ? { ...currentDoc.pageNumbers } : undefined,
          selectedId,
          selectedOverlayId,
          selectedOverlayIds: [...selectedOverlayIds]
        })
        if (redoStack.length > HISTORY_LIMIT) redoStack.shift()
        redoByDoc.set(activeDocId, redoStack)
      }
      const restoredOverlayIds =
        snapshot.selectedOverlayIds ?? (snapshot.selectedOverlayId ? [snapshot.selectedOverlayId] : [])
      const action = historyActionLabel(snapshot.kind)
      apply({
        documents: documents.map((doc) =>
          doc.id === activeDocId
            ? {
                ...doc,
                pages: mergeLiveOcr(snapshot.pages, previous),
                pageNumbers: snapshot.pageNumbers ? { ...snapshot.pageNumbers } : undefined,
                selectedId: snapshot.selectedId,
                selectedOverlayId: snapshot.selectedOverlayId
              }
            : doc
        ),
        selectedId: snapshot.selectedId,
        selectedOverlayId: snapshot.selectedOverlayId,
        selectedOverlayIds: restoredOverlayIds,
        canUndo: (stack?.length ?? 0) > 0,
        canRedo: canRedoDoc(activeDocId),
        toast: action ? t('history.undone', { action }) : t('history.undoneGeneric')
      })
      revokeUnused(previous)
      applySearch()
      scheduleRecoverySave(useStore.getState)
    },

    redo: () => {
      const { activeDocId, documents, selectedId, selectedOverlayId, selectedOverlayIds } = get()
      if (!activeDocId) {
        set({ canRedo: false })
        return
      }
      const redoStack = redoByDoc.get(activeDocId)
      const snapshot = redoStack?.pop()
      historyKindByDoc.set(activeDocId, null)
      if (!snapshot) {
        set({ canRedo: false })
        return
      }
      const currentDoc = documents.find((doc) => doc.id === activeDocId)
      const previous = currentDoc?.pages ?? []
      if (currentDoc) {
        const undoStack = historyByDoc.get(activeDocId) ?? []
        undoStack.push({
          kind: snapshot.kind,
          pages: clonePages(previous),
          pageNumbers: currentDoc.pageNumbers ? { ...currentDoc.pageNumbers } : undefined,
          selectedId,
          selectedOverlayId,
          selectedOverlayIds: [...selectedOverlayIds]
        })
        if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
        historyByDoc.set(activeDocId, undoStack)
      }
      const restoredOverlayIds =
        snapshot.selectedOverlayIds ?? (snapshot.selectedOverlayId ? [snapshot.selectedOverlayId] : [])
      const action = historyActionLabel(snapshot.kind)
      apply({
        documents: documents.map((doc) =>
          doc.id === activeDocId
            ? {
                ...doc,
                dirty: true,
                pages: mergeLiveOcr(snapshot.pages, previous),
                pageNumbers: snapshot.pageNumbers ? { ...snapshot.pageNumbers } : undefined,
                selectedId: snapshot.selectedId,
                selectedOverlayId: snapshot.selectedOverlayId
              }
            : doc
        ),
        selectedId: snapshot.selectedId,
        selectedOverlayId: snapshot.selectedOverlayId,
        selectedOverlayIds: restoredOverlayIds,
        canUndo: canUndoDoc(activeDocId),
        canRedo: (redoStack?.length ?? 0) > 0,
        toast: action ? t('history.redone', { action }) : t('history.redoneGeneric')
      })
      revokeUnused(previous)
      applySearch()
      scheduleRecoverySave(useStore.getState)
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
  if (page.ocrWords === undefined) return false
  if (page.ocrUserFixed) return true
  if (page.ocrSource === 'pdf') return true
  if (!page.ocrSource) return false
  if (page.ocrSource !== 'win' && page.ocrSource !== 'tess') return false
  return page.ocrRevision === OCR_REVISION
}

function canReplaceOcr(page: PageItem, imageUrl: string): boolean {
  if (page.imageUrl !== imageUrl) return false
  return !ocrSettled(page)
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
                  ? {
                      ...item,
                      ocrText: result.text,
                      ocrWords: result.words,
                      ocrSource: result.source,
                      ocrRevision: OCR_REVISION
                    }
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
                  ? { ...item, ocrText: '', ocrWords: [], ocrSource: 'tess', ocrRevision: OCR_REVISION }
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
