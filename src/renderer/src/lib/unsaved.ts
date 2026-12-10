import { useStore } from '../store'

export type UnsavedKind = 'tab' | 'app' | 'update'
export type UnsavedChoice = 'save' | 'discard' | 'cancel'

export interface UnsavedPrompt {
  kind: UnsavedKind
  names: string[]
}

let prompt: UnsavedPrompt | null = null
let resolver: ((choice: UnsavedChoice) => void) | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeUnsaved(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getUnsavedPrompt(): UnsavedPrompt | null {
  return prompt
}

export function unsavedPromptOpen(): boolean {
  return prompt !== null
}

function ask(kind: UnsavedKind, names: string[]): Promise<UnsavedChoice> {
  resolver?.('cancel')
  prompt = { kind, names }
  emit()
  return new Promise((resolve) => {
    resolver = resolve
  })
}

export function answerUnsaved(choice: UnsavedChoice): void {
  const done = resolver
  resolver = null
  prompt = null
  emit()
  done?.(choice)
}

async function saveDoc(id: string): Promise<boolean> {
  const state = useStore.getState()
  if (state.activeDocId !== id) state.selectDocument(id)
  const saved = await useStore.getState().saveDocument()
  return saved && !useStore.getState().documents.find((doc) => doc.id === id)?.dirty
}

export async function requestCloseDocument(id: string): Promise<void> {
  const doc = useStore.getState().documents.find((item) => item.id === id)
  if (!doc) return
  if (!doc.dirty) {
    useStore.getState().closeDocument(id)
    return
  }
  const choice = await ask('tab', [doc.name])
  if (choice === 'cancel') return
  if (choice === 'save' && !(await saveDoc(id))) return
  useStore.getState().closeDocument(id)
}

/** Resolves true when it is fine to go ahead (everything saved, or the user chose not to save). */
export async function settleDirtyDocuments(kind: 'app' | 'update'): Promise<boolean> {
  const dirty = useStore.getState().documents.filter((doc) => doc.dirty)
  if (dirty.length === 0) return true
  const choice = await ask(
    kind,
    dirty.map((doc) => doc.name)
  )
  if (choice === 'cancel') return false
  if (choice === 'discard') return true
  for (const doc of dirty) {
    if (!(await saveDoc(doc.id))) return false
  }
  return true
}
