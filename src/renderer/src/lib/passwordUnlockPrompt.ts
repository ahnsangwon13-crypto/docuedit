export type PasswordUnlockChoice = 'remove' | 'keep' | null

export interface PasswordUnlockPromptState {
  fileName: string
}

type Listener = () => void

const listeners = new Set<Listener>()
let state: PasswordUnlockPromptState | null = null
let waiter: ((choice: PasswordUnlockChoice) => void) | null = null
let chain: Promise<unknown> = Promise.resolve()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribePasswordUnlockPrompt(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPasswordUnlockPromptState(): PasswordUnlockPromptState | null {
  return state
}

export function askRemovePdfPassword(fileName: string): Promise<PasswordUnlockChoice> {
  const next = chain.then(
    () =>
      new Promise<PasswordUnlockChoice>((resolve) => {
        waiter = resolve
        state = { fileName }
        emit()
      })
  )
  chain = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

export function resolvePasswordUnlockPrompt(choice: PasswordUnlockChoice): void {
  const resolve = waiter
  waiter = null
  if (state) {
    state = null
    emit()
  }
  resolve?.(choice)
}
