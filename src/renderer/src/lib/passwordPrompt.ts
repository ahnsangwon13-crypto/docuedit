type PasswordPromptState = {
  fileName: string
  incorrect: boolean
} | null

type Listener = () => void

const listeners = new Set<Listener>()
let state: PasswordPromptState = null
let waiter: ((password: string | null) => void) | null = null
let chain: Promise<unknown> = Promise.resolve()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribePasswordPrompt(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPasswordPromptState(): PasswordPromptState {
  return state
}

export function askPdfPassword(fileName: string, incorrect: boolean): Promise<string | null> {
  const next = chain.then(
    () =>
      new Promise<string | null>((resolve) => {
        waiter = resolve
        state = { fileName, incorrect }
        emit()
      })
  )
  chain = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

export function submitPdfPassword(password: string): void {
  const resolve = waiter
  waiter = null
  resolve?.(password)
}

export function cancelPdfPassword(): void {
  const resolve = waiter
  waiter = null
  if (state) {
    state = null
    emit()
  }
  resolve?.(null)
}

export function clearPasswordPrompt(): void {
  waiter = null
  if (!state) return
  state = null
  emit()
}
