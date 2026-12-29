import { Capacitor, registerPlugin } from '@capacitor/core'

interface DocumentsPlugin {
  write: (piece: { name: string; data: string; first: boolean }) => Promise<void>
  share: (file: { name: string }) => Promise<void>
  save: (file: { name: string }) => Promise<{ saved: boolean }>
  clear: () => Promise<void>
}

/** True inside the Android app, false in a browser. */
export const isApp = Capacitor.isNativePlatform()
const documents = registerPlugin<DocumentsPlugin>('Documents')

/** A multiple of three, so the base64 pieces join without padding in between. */
export const PIECE = 768 * 1024

export function base64(piece: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(piece)
  })
}

async function hand(file: File): Promise<void> {
  for (let at = 0; at === 0 || at < file.size; at += PIECE) {
    await documents.write({ name: file.name, data: await base64(file.slice(at, at + PIECE)), first: at === 0 })
  }
}

export function canShare(file: File): boolean {
  return isApp || Boolean(navigator.canShare?.({ files: [file] }))
}

/** Rejects only when sharing failed, not when the user changed their mind. */
export async function share(file: File): Promise<void> {
  if (isApp) {
    await hand(file)
    await documents.share({ name: file.name })
    return
  }
  await navigator.share({ files: [file] }).catch((error: unknown) => {
    if ((error as { name?: string })?.name !== 'AbortError') throw error
  })
}

/** Resolves true when the app knows the file was stored; a browser shows its own download message. */
export async function save(file: File): Promise<boolean> {
  if (isApp) {
    await hand(file)
    return (await documents.save({ name: file.name })).saved
  }
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return false
}

/** Deletes prepared PDFs and camera originals kept by the app. */
export function forgetFiles(): void {
  if (isApp) void documents.clear().catch(() => undefined)
}
