export interface SavedStamp {
  id: string
  label: string
  dataUrl: string
  createdAt: number
}

export interface SaveStampResult {
  stamps: SavedStamp[]
  saved: boolean
  reason?: string
}

const STORAGE_KEY = 'docuedit:saved-stamps:v1'
const MAX_STAMPS = 12
const DEFAULT_MAX_EDGE = 600

export function loadSavedStamps(): SavedStamp[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is SavedStamp =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.dataUrl === 'string' &&
          item.dataUrl.startsWith('data:image/')
      )
      .slice(0, MAX_STAMPS)
  } catch {
    return []
  }
}

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false
  return (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014
  )
}

function writeSavedStamps(stamps: SavedStamp[]): { ok: boolean; reason?: string } {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stamps.slice(0, MAX_STAMPS)))
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      reason: isQuotaError(error)
        ? '서명 보관함 용량이 가득 찼습니다. 사용하지 않는 서명을 삭제한 뒤 다시 저장해 주세요.'
        : '서명 보관함에 저장하지 못했습니다.'
    }
  }
}

/**
 * Scales down any stamp or signature image larger than `maxEdge` on its long edge to PNG
 * while preserving aspect ratio and transparency.
 */
export function shrinkStampDataUrl(dataUrl: string, maxEdge = DEFAULT_MAX_EDGE): Promise<string> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => {
      const srcW = image.naturalWidth
      const srcH = image.naturalHeight
      const longEdge = Math.max(srcW, srcH)
      if (longEdge <= maxEdge || srcW < 1 || srcH < 1) {
        resolve(dataUrl)
        return
      }
      const scale = maxEdge / longEdge
      const w = Math.max(1, Math.round(srcW * scale))
      const h = Math.max(1, Math.round(srcH * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(dataUrl)
        return
      }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(image, 0, 0, w, h)
      resolve(canvas.toDataURL('image/png'))
    }
    image.onerror = () => resolve(dataUrl)
    image.src = dataUrl
  })
}

export function saveStamp(dataUrl: string, label?: string): SaveStampResult {
  const current = loadSavedStamps()
  const existing = current.filter((item) => item.dataUrl !== dataUrl)
  const next: SavedStamp = {
    id: crypto.randomUUID(),
    label: label?.trim() || `서명 ${existing.length + 1}`,
    dataUrl,
    createdAt: Date.now()
  }
  const updated = [next, ...existing].slice(0, MAX_STAMPS)
  const write = writeSavedStamps(updated)
  if (!write.ok) {
    return {
      stamps: current,
      saved: false,
      reason: write.reason
    }
  }
  return { stamps: updated, saved: true }
}

export function deleteSavedStamp(id: string): SavedStamp[] {
  const updated = loadSavedStamps().filter((item) => item.id !== id)
  writeSavedStamps(updated)
  return updated
}

/**
 * Removes near-white neutral background pixels from a scanned signature or stamp image
 * while keeping colored ink (e.g. red seal) and dark strokes crisp with soft edges.
 */
export function removeWhiteBackground(source: HTMLCanvasElement | HTMLImageElement, width: number, height: number): string {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return ''
  ctx.drawImage(source, 0, 0, w, h)
  const imageData = ctx.getImageData(0, 0, w, h)
  const data = imageData.data
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a === 0) continue
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const lum = r * 0.299 + g * 0.587 + b * 0.114
    const spread = Math.max(r, g, b) - Math.min(r, g, b)
    // Pure white / light gray paper becomes transparent; colored ink (high spread) is preserved.
    if (lum >= 225 && spread < 30) {
      data[i + 3] = 0
    } else if (lum >= 185 && spread < 26) {
      const fade = (225 - lum) / 40
      data[i + 3] = Math.round(a * Math.max(0, Math.min(1, fade)))
    }
  }
  ctx.putImageData(imageData, 0, 0)
  return canvas.toDataURL('image/png')
}
