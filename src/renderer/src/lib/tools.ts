import { insertChosenImages, isTypingTarget } from './clipboardImage'
import { openedToFiles } from './files'
import { useStore } from '../store'

export function idleShortcut(event: KeyboardEvent): boolean {
  if (event.isComposing || event.keyCode === 229) return false
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
  if (event.repeat) return false
  if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return false
  if (document.querySelector('.modal-backdrop')) return false
  return true
}

function hasPage(): boolean {
  return useStore.getState().pages.length > 0
}

export async function openDocuments(): Promise<void> {
  const state = useStore.getState()
  if (state.busy) return
  const files = openedToFiles(await window.api.openFiles())
  await useStore.getState().addFiles(files)
}

export async function appendDocuments(): Promise<void> {
  const state = useStore.getState()
  if (state.busy) return
  const files = openedToFiles(await window.api.openFiles())
  if (files.length === 0) return
  await useStore.getState().addFiles(files, state.activeDocId ? { targetDocId: state.activeDocId } : undefined)
}

export async function pickAndInsertImages(): Promise<void> {
  const state = useStore.getState()
  if (state.busy) return
  const files = openedToFiles(await window.api.openImages())
  if (files.length === 0) return
  try {
    await insertChosenImages(files)
  } catch {
    useStore.getState().setToast('이미지를 붙이지 못했습니다.')
  }
}

export function enterSelect(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool('select')
}

export function enterText(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool('text')
}

export function enterRedact(): void {
  const state = useStore.getState()
  if (state.busy) return
  if (state.tool === 'redact') {
    state.setTool('select')
    return
  }
  const page = state.pages.find((item) => item.id === state.selectedId) ?? state.pages[0]
  if (!page) return
  if (page.ocrWords === undefined) {
    state.setToast(state.status.startsWith('글자 인식') ? state.status : '글자 인식 중')
  } else if (page.ocrWords.length === 0) {
    state.setToast('이 페이지에서 인식된 글자가 없습니다.')
    return
  }
  state.setTool('redact')
}

export function enterMask(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool(state.tool === 'mask' ? 'select' : 'mask')
}

export function enterCrop(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool(state.tool === 'crop' ? 'select' : 'crop')
}

export function enterRegionOcr(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool(state.tool === 'regionOcr' ? 'select' : 'regionOcr')
}

export function enterSymbol(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool(state.tool === 'symbol' ? 'select' : 'symbol')
}

export function enterHighlight(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool(state.tool === 'highlight' ? 'select' : 'highlight')
}

export function enterShape(): void {
  const state = useStore.getState()
  if (state.busy || !hasPage()) return
  state.setTool(state.tool === 'shape' ? 'select' : 'shape')
}
