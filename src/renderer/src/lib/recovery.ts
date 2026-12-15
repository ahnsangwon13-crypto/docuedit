import type { DocType, OpenDocument, Overlay } from '../types'

// Remembers which blob URLs were already flushed to disk in this session so autosave skips re-writing them.
const savedUrlToFile = new Map<string, { file: string; mime: string }>()
let timer = 0
let inFlight = false

export function scheduleRecoverySave(getState: () => { documents: OpenDocument[]; activeDocId: string | null }): void {
  if (!window.api?.saveRecovery) return
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    timer = 0
    void flushRecovery(getState)
  }, 2500)
}

async function flushRecovery(getState: () => { documents: OpenDocument[]; activeDocId: string | null }): Promise<void> {
  if (inFlight || !window.api?.saveRecovery) return
  inFlight = true
  try {
    const { documents, activeDocId } = getState()
    const dirtyDocs = documents.filter((doc) => doc.dirty && doc.pages.length > 0)
    if (dirtyDocs.length === 0) {
      savedUrlToFile.clear()
      await window.api.saveRecovery({ activeDocId: null, documents: [], newImages: [] })
      return
    }
    const newImages: Array<{ file: string; data: Uint8Array }> = []
    const serialized = []
    for (const doc of dirtyDocs) {
      const pages = []
      for (const page of doc.pages) {
        let entry = savedUrlToFile.get(page.imageUrl)
        if (!entry) {
          try {
            const blob = await (await fetch(page.imageUrl)).blob()
            const mime = blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
            const ext = mime === 'image/jpeg' ? 'jpg' : 'png'
            const file = `img-${page.id}-${Date.now().toString(36)}.${ext}`
            const data = new Uint8Array(await blob.arrayBuffer())
            newImages.push({ file, data })
            entry = { file, mime }
            savedUrlToFile.set(page.imageUrl, entry)
          } catch {
            continue
          }
        }
        pages.push({
          id: page.id,
          sourceName: page.sourceName,
          width: page.width,
          height: page.height,
          docType: page.docType,
          overlays: page.overlays,
          imgFile: entry.file,
          mime: entry.mime
        })
      }
      if (pages.length > 0) {
        serialized.push({
          id: doc.id,
          name: doc.name,
          savedPath: doc.savedPath,
          selectedId: doc.selectedId,
          pages
        })
      }
    }
    await window.api.saveRecovery({ activeDocId, documents: serialized, newImages })
  } catch {
    /* ignore autosave failure */
  } finally {
    inFlight = false
  }
}

export async function restoreRecoveryDocuments(): Promise<{
  activeDocId: string | null
  documents: OpenDocument[]
} | null> {
  const loaded = await window.api?.loadRecovery?.()
  if (!loaded || loaded.documents.length === 0) return null
  const documents: OpenDocument[] = loaded.documents.map((doc) => {
    const pages = doc.pages.map((page) => {
      const bytes = new Uint8Array(page.data.byteLength)
      bytes.set(page.data)
      const url = URL.createObjectURL(new Blob([bytes], { type: page.mime || 'image/png' }))
      return {
        id: page.id,
        sourceName: page.sourceName,
        imageUrl: url,
        width: page.width,
        height: page.height,
        docType: (page.docType || 'other') as DocType,
        overlays: (Array.isArray(page.overlays) ? page.overlays : []) as Overlay[]
      }
    })
    return {
      id: doc.id,
      name: doc.name,
      savedPath: doc.savedPath,
      selectedId: doc.selectedId && pages.some((p) => p.id === doc.selectedId) ? doc.selectedId : (pages[0]?.id ?? null),
      selectedOverlayId: null,
      dirty: true,
      pages
    }
  })
  return { activeDocId: loaded.activeDocId, documents }
}
