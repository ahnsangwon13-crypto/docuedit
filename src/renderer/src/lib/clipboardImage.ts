import type { ImageOverlay, PageItem } from '../types'
import { openedToFiles } from './files'
import { loadImage } from './images'
import { useStore } from '../store'

let insertUntil = 0
let inserting: Promise<boolean> | null = null

export function isRasterImage(file: File): boolean {
  const name = file.name.toLowerCase()
  return (
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png')
  )
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export async function appendImageFiles(files: File[]): Promise<boolean> {
  const images = files.filter(isRasterImage)
  if (images.length === 0) return false
  const state = useStore.getState()
  if (state.activeDocId) {
    await state.addFiles(images, { targetDocId: state.activeDocId })
  } else {
    await state.addFiles(images, { merge: images.length > 1 })
  }
  return true
}

export function imageFilesFromPaste(event: ClipboardEvent): File[] {
  const fromList = [...(event.clipboardData?.files ?? [])].filter(isRasterImage)
  if (fromList.length > 0) return fromList
  const files: File[] = []
  for (const item of event.clipboardData?.items ?? []) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (file && isRasterImage(file)) files.push(file)
  }
  return files
}

export interface SignatureClip {
  dataUrl: string
  width: number
  height: number
  x: number
  y: number
  stamp?: 'signature' | 'image'
}

let signatureMemory: (SignatureClip & { fingerprint: string }) | null = null
let signaturePasteUntil = 0
let signatureNudge = 0
let signatureNudgeKey = ''
let ocrPasteGuard = false

export function setOcrPasteGuard(active: boolean): void {
  ocrPasteGuard = active
}

export function ocrPasteBlocked(): boolean {
  return ocrPasteGuard
}

export function clearSignatureClipboardMemory(): void {
  signatureMemory = null
}

export function copySignatureClip(clip: SignatureClip): boolean {
  try {
    const result = window.api.writeClipboardSignature?.(clip)
    if (!result?.ok) return false
    signatureMemory = { ...clip, fingerprint: result.fingerprint }
    signatureNudge = 0
    signatureNudgeKey = ''
    return true
  } catch {
    return false
  }
}

export function readSignatureClip(): SignatureClip | null {
  try {
    const fromHtml = window.api.readClipboardSignature?.()
    if (fromHtml?.dataUrl?.startsWith('data:image/')) return fromHtml
  } catch {
    /* fall through to the in-app copy */
  }
  if (!signatureMemory) return null
  try {
    const fingerprint = window.api.clipboardImageFingerprint?.() ?? ''
    if (fingerprint && fingerprint === signatureMemory.fingerprint) {
      const { fingerprint: _fp, ...clip } = signatureMemory
      return clip
    }
  } catch {
    return null
  }
  return null
}

export function pasteSignatureClip(): boolean {
  if (ocrPasteGuard) return false
  const clip = readSignatureClip()
  if (!clip) return false
  if (Date.now() < signaturePasteUntil) return true
  const state = useStore.getState()
  const page = state.pages.find((item) => item.id === state.selectedId) ?? state.pages[0]
  if (!page) return false
  signaturePasteUntil = Date.now() + 280
  const key = `${clip.dataUrl.length}:${clip.x}:${clip.y}:${clip.width}:${clip.height}`
  signatureNudge = key === signatureNudgeKey ? signatureNudge + 1 : 1
  signatureNudgeKey = key
  const width = Math.max(8, Math.min(clip.width, page.width))
  const height = Math.max(8, Math.min(clip.height, page.height))
  const shift = 18 * signatureNudge
  const x = Math.max(0, Math.min(clip.x + shift, Math.max(0, page.width - width)))
  const y = Math.max(0, Math.min(clip.y + shift, Math.max(0, page.height - height)))
  state.addOverlay(page.id, {
    id: crypto.randomUUID(),
    type: clip.stamp === 'image' ? 'image' : 'signature',
    x,
    y,
    width,
    height,
    dataUrl: clip.dataUrl
  })
  if (state.tool === 'sign') state.setTool('select')
  return true
}

export function clipboardHasImage(): boolean {
  try {
    return Boolean(window.api?.hasClipboardImage?.())
  } catch {
    return false
  }
}

async function insertOnce(work: () => Promise<boolean>): Promise<boolean> {
  if (Date.now() < insertUntil) return true
  if (inserting) return inserting
  insertUntil = Date.now() + 400
  inserting = work().finally(() => {
    inserting = null
  })
  return inserting
}

function currentPage(): PageItem | undefined {
  const state = useStore.getState()
  return state.pages.find((item) => item.id === state.selectedId) ?? state.pages[0]
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result === 'string' && result.startsWith('data:image/')) resolve(result)
      else reject(new Error('이미지를 읽지 못했습니다.'))
    }
    reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'))
    reader.readAsDataURL(file)
  })
}

function fitImageBox(
  page: PageItem,
  imgW: number,
  imgH: number,
  nudge: number,
  at?: { x: number; y: number }
): { x: number; y: number; width: number; height: number } {
  const maxW = page.width * 0.5
  const maxH = page.height * 0.55
  const scale = Math.min(maxW / Math.max(1, imgW), maxH / Math.max(1, imgH))
  const width = Math.max(24, Math.min(page.width, imgW * scale))
  const height = Math.max(24, Math.min(page.height, imgH * scale))
  const cx = at ? at.x - width / 2 + nudge : (page.width - width) / 2 + 12 + nudge
  const cy = at ? at.y - height / 2 + nudge : (page.height - height) / 2 + 12 + nudge
  const x = Math.max(0, Math.min(cx, page.width - width))
  const y = Math.max(0, Math.min(cy, page.height - height))
  return { x, y, width, height }
}

/** Places dropped image files on the shown page, centred on the drop point. */
export function dropImagesOnPage(files: File[], clientX: number, clientY: number, pageRect: DOMRect): Promise<boolean> {
  const page = currentPage()
  if (!page || pageRect.width <= 0) return placeImageFiles(files)
  const scale = pageRect.width / page.width
  const at = { x: (clientX - pageRect.left) / scale, y: (clientY - pageRect.top) / scale }
  return placeImageFiles(files, at)
}

async function placeImageFiles(files: File[], at?: { x: number; y: number }): Promise<boolean> {
  const images = files.filter(isRasterImage)
  if (images.length === 0) return false
  const page = currentPage()
  if (!page) {
    const opened = await appendImageFiles(images)
    if (opened) useStore.getState().setToast('페이지가 없어 새 페이지로 열었습니다.')
    return opened
  }
  const existing = page.overlays.filter((item) => item.type === 'image').length
  const overlays: ImageOverlay[] = []
  for (const [index, file] of images.entries()) {
    const url = URL.createObjectURL(file)
    try {
      const image = await loadImage(url)
      const dataUrl = await readFileAsDataUrl(file)
      overlays.push({
        id: crypto.randomUUID(),
        type: 'image',
        ...fitImageBox(page, image.naturalWidth, image.naturalHeight, (at ? index : existing + index) * 18, at),
        dataUrl
      })
    } catch {
      useStore.getState().setToast('이미지를 붙이지 못했습니다.')
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  if (overlays.length === 0) {
    useStore.getState().setToast('이미지를 붙이지 못했습니다.')
    return false
  }
  const state = useStore.getState()
  state.addOverlays(page.id, overlays)
  if (state.tool === 'sign') state.setTool('select')
  return true
}

export function insertClipboardImage(): Promise<boolean> {
  if (!clipboardHasImage()) return Promise.resolve(false)
  return insertOnce(async () => {
    const filePath = await window.api.readClipboardImage()
    if (!filePath) return false
    const files = openedToFiles(await window.api.readPaths([filePath]))
    return placeImageFiles(files)
  })
}

export function insertPastedImages(files: File[]): Promise<boolean> {
  if (files.length === 0) return Promise.resolve(false)
  return insertOnce(() => placeImageFiles(files))
}

export function insertChosenImages(files: File[]): Promise<boolean> {
  if (files.length === 0) return Promise.resolve(false)
  return placeImageFiles(files)
}

async function toPngDataUrl(url: string): Promise<string | null> {
  const image = await loadImage(url)
  if (image.naturalWidth < 1 || image.naturalHeight < 1) return null
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(image, 0, 0)
  const dataUrl = canvas.toDataURL('image/png')
  return dataUrl.startsWith('data:image/png') ? dataUrl : null
}

export async function copyImageUrlToClipboard(url: string): Promise<boolean> {
  try {
    const dataUrl = await toPngDataUrl(url)
    if (!dataUrl) return false
    clearSignatureClipboardMemory()
    return Boolean(await window.api.writeClipboardImage(dataUrl))
  } catch {
    return false
  }
}
