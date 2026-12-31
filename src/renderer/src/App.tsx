import { useEffect, useRef, useState } from 'react'
import { AboutDialog } from './components/AboutDialog'
import { DocTabs } from './components/DocTabs'
import { DropZone } from './components/DropZone'
import { PageCanvas } from './components/PageCanvas'
import { PageList } from './components/PageList'
import { PageNumberModal } from './components/PageNumberModal'
import { PageOverview } from './components/PageOverview'
import { PdfSaveModal } from './components/PdfSaveModal'
import { PrintPreviewModal } from './components/PrintPreviewModal'
import { ScanEnhanceModal } from './components/ScanEnhanceModal'
import { SearchBar } from './components/SearchBar'
import { PasswordModal } from './components/PasswordModal'
import { PasswordSaveModal } from './components/PasswordSaveModal'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { SignatureModal } from './components/SignatureModal'
import { Toolbar } from './components/Toolbar'
import { UpdateDialog } from './components/UpdateDialog'
import { UnsavedDialog } from './components/UnsavedDialog'
import { WatermarkModal } from './components/WatermarkModal'
import { clipboardHasImage, dropImagesOnPage, imageFilesFromPaste, insertClipboardImage, insertPastedImages, isRasterImage, isTypingTarget, ocrPasteBlocked, pasteSignatureClip } from './lib/clipboardImage'
import { initPrefs } from './lib/prefs'
import { useT } from './lib/i18n'
import { settleDirtyDocuments, unsavedPromptOpen } from './lib/unsaved'
import { enterCrop, enterHighlight, enterMask, enterRedact, enterSelect, enterText, idleShortcut, openDocuments, pickAndInsertImages } from './lib/tools'
import { openedToFiles, tagSourcePath } from './lib/files'
import { koreanFonts } from './lib/fonts'
import { useStore } from './store'

const SIDEBAR_COLLAPSED_KEY = 'docuedit.sidebarCollapsed'

export default function App() {
  const t = useT()
  const documents = useStore((s) => s.documents)
  const activeDocId = useStore((s) => s.activeDocId)
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)
  const busy = useStore((s) => s.busy)
  const canCancelBusy = useStore((s) => s.canCancelBusy)
  const status = useStore((s) => s.status)
  const toast = useStore((s) => s.toast)
  const activeDoc = documents.find((doc) => doc.id === activeDocId)
  const selectedPage = pages.find((page) => page.id === selectedId) ?? pages[0]
  const [signOpen, setSignOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [watermarkOpen, setWatermarkOpen] = useState(false)
  const [pageNumberOpen, setPageNumberOpen] = useState(false)
  const [scanEnhanceOpen, setScanEnhanceOpen] = useState(false)
  const [pdfSaveTab, setPdfSaveTab] = useState<'optimize' | 'split' | null>(null)
  const [printPreview, setPrintPreview] = useState<{ initialRange: 'all' | 'current' } | null>(null)
  const [updateOffer, setUpdateOffer] = useState<{
    version: string
    notes: string[]
    history: { version: string; date: string; notes: string[] }[]
    fast?: boolean
  } | null>(null)
  const [overview, setOverview] = useState(false)
  const overviewRef = useRef(overview)
  overviewRef.current = overview
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY)
      return saved === 'true' || saved === '1'
    } catch {
      return false
    }
  })

  useEffect(() => {
    initPrefs()
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(sidebarCollapsed))
    } catch {
      /* ignore storage errors */
    }
  }, [sidebarCollapsed])

  useEffect(() => {
    if (busy) return
    const timer = window.setTimeout(() => void koreanFonts(), 1200)
    return () => window.clearTimeout(timer)
  }, [busy])

  useEffect(() => {
    let alive = true
    void window.api?.checkForUpdates?.()
      .then((offer) => {
        if (alive && offer) setUpdateOffer(offer)
      })
      .catch(() => undefined)
    // Crash-recovery popup is disabled; silently remove any leftover recovery cache.
    void window.api?.clearRecovery?.().catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!window.api?.onOpenPaths) return
    return window.api.onOpenPaths((paths) => {
      void (async () => {
        const opened = await window.api.readPaths(paths)
        await useStore.getState().addFiles(openedToFiles(opened))
      })()
    })
  }, [])

  function requestCloseApp(): void {
    if (unsavedPromptOpen()) return
    void settleDirtyDocuments('app').then((ok) => {
      if (ok) window.api?.confirmClose?.()
    })
  }

  useEffect(() => {
    if (!window.api?.onCloseRequest) return
    return window.api.onCloseRequest(() => {
      requestCloseApp()
    })
  }, [])

  useEffect(() => {
    function prevent(event: DragEvent): void {
      event.preventDefault()
    }

    async function onDrop(event: DragEvent): Promise<void> {
      event.preventDefault()
      const files = [...(event.dataTransfer?.files ?? [])]
      if (files.length === 0) return
      for (const file of files) tagSourcePath(file, window.api.pathForFile?.(file))
      const el = event.target instanceof Element ? event.target : null
      const ontoDoc = Boolean(el?.closest('.workspace'))
      const activeDocId = useStore.getState().activeDocId
      const pageEl = el?.closest('.stage-inner')
      if (pageEl && activeDocId) {
        const images = files.filter(isRasterImage)
        const others = files.filter((file) => !isRasterImage(file))
        if (images.length > 0) {
          await dropImagesOnPage(images, event.clientX, event.clientY, pageEl.getBoundingClientRect())
        }
        if (others.length > 0) await useStore.getState().addFiles(others, { targetDocId: activeDocId })
        return
      }
      if (ontoDoc && activeDocId) {
        await useStore.getState().addFiles(files, { targetDocId: activeDocId })
        return
      }
      await useStore.getState().addFiles(files, { merge: files.length > 1 })
    }

    function onPaste(event: ClipboardEvent): void {
      if (isTypingTarget(event.target) || ocrPasteBlocked()) return
      if (pasteSignatureClip()) {
        event.preventDefault()
        return
      }
      const pasted = imageFilesFromPaste(event)
      if (pasted.length > 0) {
        event.preventDefault()
        void insertPastedImages(pasted)
        return
      }
      if (!clipboardHasImage()) return
      event.preventDefault()
      void insertClipboardImage()
    }

    function onKeyDown(event: KeyboardEvent): void {
      const withCmd = event.ctrlKey || event.metaKey
      const target = event.target as HTMLElement | null
      if (withCmd && event.code === 'KeyV' && !event.shiftKey && !isTypingTarget(target) && !ocrPasteBlocked()) {
        if (pasteSignatureClip()) {
          event.preventDefault()
          return
        }
        if (clipboardHasImage()) {
          event.preventDefault()
          void insertClipboardImage()
        }
      }
      if (withCmd && !event.shiftKey && !event.altKey && event.code === 'KeyW') {
        if (document.querySelector('.modal-backdrop')) return
        event.preventDefault()
        if (event.repeat) return
        window.api?.confirmClose?.()
        return
      }
      if (withCmd && !event.altKey && event.key === 'Tab') {
        if (document.querySelector('.modal-backdrop')) return
        const state = useStore.getState()
        if (state.documents.length <= 1) return
        event.preventDefault()
        const index = state.documents.findIndex((doc) => doc.id === state.activeDocId)
        const step = event.shiftKey ? -1 : 1
        const nextIndex = index < 0 ? 0 : (index + step + state.documents.length) % state.documents.length
        const nextDoc = state.documents[nextIndex]
        if (nextDoc) state.selectDocument(nextDoc.id)
        return
      }
      if (withCmd && !event.shiftKey && !event.altKey && event.code === 'KeyB') {
        if (isTypingTarget(target) || document.querySelector('.modal-backdrop')) return
        const state = useStore.getState()
        if (state.documents.length === 0) return
        event.preventDefault()
        if (event.repeat) return
        setSidebarCollapsed((prev) => !prev)
        return
      }
      if (withCmd && event.code === 'KeyP' && !event.shiftKey) {
        event.preventDefault()
        if (event.repeat || document.querySelector('.modal-backdrop')) return
        const state = useStore.getState()
        if (state.busy || state.pages.length === 0) return
        setPrintPreview({ initialRange: 'all' })
        return
      }
      if (withCmd && event.code === 'KeyS') {
        event.preventDefault()
        if (event.repeat) return
        const state = useStore.getState()
        if (state.busy || state.pages.length === 0) return
        if (event.shiftKey) void state.saveDocumentAs()
        else void state.saveDocument()
        return
      }
      if (withCmd && ((event.code === 'KeyZ' && event.shiftKey) || (event.code === 'KeyY' && !event.shiftKey))) {
        if (target?.closest('.search-bar') || isTypingTarget(target)) return
        event.preventDefault()
        const state = useStore.getState()
        if (!state.busy && state.canRedo) state.redo()
        return
      }
      if (withCmd && event.code === 'KeyZ' && !event.shiftKey) {
        if (target?.closest('.search-bar')) return
        event.preventDefault()
        const state = useStore.getState()
        if (!state.busy) state.undo()
        return
      }
      if (withCmd && event.shiftKey && event.code === 'KeyC') {
        if (isTypingTarget(target)) return
        event.preventDefault()
        const state = useStore.getState()
        if (!state.busy && state.pages.length > 0) void state.copyPageText()
        return
      }
      if (event.key === 'F1') {
        event.preventDefault()
        setShortcutsOpen((open) => !open)
        return
      }
      if (event.key === '?' && !isTypingTarget(target) && !document.querySelector('.modal-backdrop')) {
        event.preventDefault()
        setShortcutsOpen(true)
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        if (useStore.getState().pages.length === 0) return
        useStore.getState().openSearch()
        return
      }
      if (event.key === 'F3' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g')) {
        event.preventDefault()
        if (event.shiftKey) useStore.getState().prevHit()
        else useStore.getState().nextHit()
        return
      }
      if (event.key === 'Escape' && useStore.getState().searchOpen) {
        event.preventDefault()
        useStore.getState().closeSearch()
        return
      }
      if (event.key === 'Escape') {
        if (overviewRef.current) {
          setOverview(false)
          return
        }
        if (event.defaultPrevented || isTypingTarget(target) || document.querySelector('.modal-backdrop')) return
        const state = useStore.getState()
        if (state.tool !== 'select' && !state.busy) {
          event.preventDefault()
          state.setTool('select')
        }
        return
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === '=' || event.key === '+')) {
        event.preventDefault()
        useStore.getState().zoomIn()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '-') {
        event.preventDefault()
        useStore.getState().zoomOut()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '0') {
        event.preventDefault()
        useStore.getState().resetZoom()
        return
      }
      if (idleShortcut(event)) {
        const code = event.code
        if (code === 'KeyV') {
          event.preventDefault()
          enterSelect()
          return
        }
        if (code === 'KeyT') {
          event.preventDefault()
          enterText()
          return
        }
        if (code === 'KeyE') {
          event.preventDefault()
          enterRedact()
          return
        }
        if (code === 'KeyM') {
          event.preventDefault()
          enterMask()
          return
        }
        if (code === 'KeyH') {
          event.preventDefault()
          enterHighlight()
          return
        }
        if (code === 'KeyC') {
          event.preventDefault()
          enterCrop()
          return
        }
        if (code === 'KeyI') {
          event.preventDefault()
          void pickAndInsertImages()
          return
        }
        if (code === 'KeyG') {
          event.preventDefault()
          if (!useStore.getState().busy && useStore.getState().pages.length > 0) setSignOpen(true)
          return
        }
        if (code === 'KeyO') {
          event.preventDefault()
          void openDocuments()
          return
        }
        if (code === 'KeyF') {
          event.preventDefault()
          if (useStore.getState().pages.length > 0) useStore.getState().openSearch()
          return
        }
        if (code === 'KeyZ') {
          event.preventDefault()
          const state = useStore.getState()
          if (!state.busy && state.canUndo) state.undo()
          return
        }
      }
      if ((event.key === 'PageUp' || event.key === 'PageDown') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (event.defaultPrevented || isTypingTarget(target) || document.querySelector('.modal-backdrop, .pop-menu')) return
        if (useStore.getState().pages.length === 0) return
        event.preventDefault()
        useStore.getState().selectAdjacentPage(event.key === 'PageDown' ? 1 : -1)
        return
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (event.defaultPrevented || isTypingTarget(target) || document.querySelector('.modal-backdrop, .pop-menu')) return
        event.preventDefault()
        useStore.getState().selectAdjacentPage(event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const state = useStore.getState()
      if (state.selectedOverlayIds.length > 0 && state.selectedId) {
        if (state.selectedOverlayIds.length > 1) state.removeOverlays(state.selectedId, state.selectedOverlayIds)
        else state.removeOverlay(state.selectedId, state.selectedOverlayIds[0])
        return
      }
      if (state.selectedId) state.deletePage(state.selectedId)
    }

    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', onDrop)
    window.addEventListener('paste', onPaste)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', onDrop)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  useEffect(() => {
    window.api?.setIdleWindow?.(documents.length === 0)
  }, [documents.length === 0])

  useEffect(() => {
    if (!selectedPage) {
      window.api?.setPageMetrics?.(null)
      return
    }
    window.api?.setPageMetrics?.({
      width: selectedPage.width,
      height: selectedPage.height,
      sidebarWidth: overview ? 0 : sidebarCollapsed ? 36 : 156
    })
  }, [selectedPage?.width, selectedPage?.height, sidebarCollapsed, overview])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => useStore.getState().setToast(null), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  return (
    <div className="app">
      <Toolbar
        onSign={() => setSignOpen(true)}
        onAbout={() => setAboutOpen(true)}
        onShortcuts={() => setShortcutsOpen(true)}
        onPrint={(selectedOnly) => {
          const state = useStore.getState()
          if (state.busy || state.pages.length === 0) return
          setPrintPreview({ initialRange: selectedOnly ? 'current' : 'all' })
        }}
        onWatermark={() => {
          const state = useStore.getState()
          if (state.busy || state.pages.length === 0) return
          setWatermarkOpen(true)
        }}
        onPageNumbers={() => {
          const state = useStore.getState()
          if (state.busy || state.pages.length === 0) return
          setPageNumberOpen(true)
        }}
        onScanEnhance={() => {
          const state = useStore.getState()
          if (state.busy || !state.selectedId) return
          setScanEnhanceOpen(true)
        }}
        onPdfSaveOptions={() => {
          const state = useStore.getState()
          if (state.busy || state.pages.length === 0) return
          setPdfSaveTab('optimize')
        }}
        onPdfSplit={() => {
          const state = useStore.getState()
          if (state.busy || state.pages.length === 0) return
          setPdfSaveTab('split')
        }}
        overview={overview}
        onToggleOverview={() => setOverview((open) => !open)}
      />
      {documents.length === 0 ? (
        <div className="stage empty-stage">
          <DropZone />
        </div>
      ) : (
        <div
          className={
            overview
              ? 'workspace overview-mode'
              : sidebarCollapsed
                ? 'workspace sidebar-collapsed'
                : 'workspace'
          }
        >
          {overview ? (
            <>
              <PageOverview
                onOpen={(id) => {
                  useStore.getState().selectPage(id)
                  setOverview(false)
                }}
              />
              <SearchBar />
            </>
          ) : (
            <>
              <PageList
                collapsed={sidebarCollapsed}
                onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
                overview={overview}
                onToggleOverview={() => setOverview((v) => !v)}
              />
              <div className="stage-area">
                <PageCanvas />
                <SearchBar />
              </div>
            </>
          )}
        </div>
      )}
      <DocTabs />
      {busy ? (
        <div className="busy-mask" role="status" aria-live="polite">
          <div className="busy-pill">
            <span>{status || t('common.processing')}</span>
            {canCancelBusy ? (
              <button
                type="button"
                className="status-cancel-btn"
                onClick={() => useStore.getState().cancelBusy()}
              >
                {t('busy.cancel')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {signOpen ? <SignatureModal onClose={() => setSignOpen(false)} /> : null}
      {aboutOpen ? <AboutDialog onClose={() => setAboutOpen(false)} /> : null}
      {shortcutsOpen ? <ShortcutsDialog onClose={() => setShortcutsOpen(false)} /> : null}
      {watermarkOpen ? (
        <WatermarkModal
          initial={selectedPage?.watermark}
          hasAnyWatermark={pages.some((p) => Boolean(p.watermark?.text.trim()))}
          onApply={(config, scope) => useStore.getState().setWatermark(config, scope)}
          onClear={(scope) => useStore.getState().setWatermark(undefined, scope)}
          onClose={() => setWatermarkOpen(false)}
        />
      ) : null}
      {pageNumberOpen ? (
        <PageNumberModal
          initial={activeDoc?.pageNumbers}
          totalPages={pages.length}
          onApply={(config) => useStore.getState().setPageNumbers(config)}
          onClear={() => useStore.getState().setPageNumbers(undefined)}
          onClose={() => setPageNumberOpen(false)}
        />
      ) : null}
      {scanEnhanceOpen && selectedPage ? (
        <ScanEnhanceModal
          page={selectedPage}
          onApply={(enhanced) => useStore.getState().replacePageImage(selectedPage.id, enhanced)}
          onClose={() => setScanEnhanceOpen(false)}
        />
      ) : null}
      {pdfSaveTab && activeDoc ? (
        <PdfSaveModal
          pages={pages}
          defaultName={activeDoc.name}
          pageNumbers={activeDoc.pageNumbers}
          initialTab={pdfSaveTab}
          onSaveOptimized={(opts) => useStore.getState().exportPdfAdvanced(opts)}
          onSplitSave={(groups) => useStore.getState().splitPdf(groups)}
          onClose={() => setPdfSaveTab(null)}
        />
      ) : null}
      {printPreview ? (
        <PrintPreviewModal
          initialRange={printPreview.initialRange}
          onClose={() => setPrintPreview(null)}
        />
      ) : null}
      {updateOffer ? <UpdateDialog offer={updateOffer} onLater={() => setUpdateOffer(null)} /> : null}
      <PasswordModal />
      <PasswordSaveModal />
      <UnsavedDialog />
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  )
}
