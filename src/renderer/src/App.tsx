import { useEffect, useState } from 'react'
import { AboutDialog } from './components/AboutDialog'
import { DocTabs } from './components/DocTabs'
import { DropZone } from './components/DropZone'
import { PageCanvas } from './components/PageCanvas'
import { PageList } from './components/PageList'
import { PageOverview } from './components/PageOverview'
import { SearchBar } from './components/SearchBar'
import { PasswordModal } from './components/PasswordModal'
import { SignatureModal } from './components/SignatureModal'
import { Toolbar } from './components/Toolbar'
import { UpdateDialog } from './components/UpdateDialog'
import { clipboardHasImage, imageFilesFromPaste, insertClipboardImage, insertPastedImages, isTypingTarget, ocrPasteBlocked, pasteSignatureClip } from './lib/clipboardImage'
import { openedToFiles, tagSourcePath } from './lib/files'
import { useStore } from './store'

export default function App() {
  const documents = useStore((s) => s.documents)
  const busy = useStore((s) => s.busy)
  const status = useStore((s) => s.status)
  const toast = useStore((s) => s.toast)
  const [signOpen, setSignOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [updateOffer, setUpdateOffer] = useState<{
    version: string
    notes: string[]
    history: { version: string; date: string; notes: string[] }[]
  } | null>(null)
  const [overview, setOverview] = useState(false)

  useEffect(() => {
    let alive = true
    void window.api?.checkForUpdates?.()
      .then((offer) => {
        if (alive && offer) setUpdateOffer(offer)
      })
      .catch(() => undefined)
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
      if (withCmd && event.code === 'KeyS') {
        event.preventDefault()
        if (event.repeat) return
        const state = useStore.getState()
        if (state.busy || state.pages.length === 0) return
        if (event.shiftKey) void state.saveDocumentAs()
        else void state.saveDocument()
        return
      }
      if (withCmd && event.code === 'KeyZ' && !event.shiftKey) {
        if (target?.closest('.search-bar')) return
        event.preventDefault()
        const state = useStore.getState()
        if (!state.busy) state.undo()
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
        setOverview(false)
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
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
        event.preventDefault()
        useStore.getState().selectAdjacentPage(event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const state = useStore.getState()
      if (state.selectedOverlayId && state.selectedId) {
        state.removeOverlay(state.selectedId, state.selectedOverlayId)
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
    if (!toast) return
    const timer = window.setTimeout(() => useStore.getState().setToast(null), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  return (
    <div className="app">
      <Toolbar
        onSign={() => setSignOpen(true)}
        onAbout={() => setAboutOpen(true)}
        overview={overview}
        onToggleOverview={() => setOverview((open) => !open)}
      />
      <SearchBar />
      {documents.length === 0 ? (
        <div className="stage empty-stage">
          <DropZone />
        </div>
      ) : (
        <div className={overview ? 'workspace overview-mode' : 'workspace'}>
          {overview ? (
            <PageOverview
              onOpen={(id) => {
                useStore.getState().selectPage(id)
                setOverview(false)
              }}
            />
          ) : (
            <>
              <PageList />
              <PageCanvas />
            </>
          )}
        </div>
      )}
      <DocTabs />
      {busy ? <div className="busy-mask">{status || '처리 중'}</div> : null}
      {signOpen ? <SignatureModal onClose={() => setSignOpen(false)} /> : null}
      {aboutOpen ? <AboutDialog onClose={() => setAboutOpen(false)} /> : null}
      {updateOffer ? <UpdateDialog offer={updateOffer} onLater={() => setUpdateOffer(null)} /> : null}
      <PasswordModal />
      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  )
}
