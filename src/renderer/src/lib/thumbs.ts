import { useEffect, useState } from 'react'
import { canvasToJpegUrl, makeThumbnail } from './images'

// Page images are full scan resolution; lists show these small copies so they don't decode every page.
export const THUMB_WIDTH = 360
export const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='

const thumbs = new Map<string, Promise<string>>()
const ready = new Map<string, string>()

function remember(imageUrl: string, pending: Promise<string>): Promise<string> {
  thumbs.set(imageUrl, pending)
  pending.then(
    (url) => {
      if (thumbs.get(imageUrl) === pending) ready.set(imageUrl, url)
      else if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    },
    () => {
      if (thumbs.get(imageUrl) === pending) thumbs.delete(imageUrl)
    }
  )
  return pending
}

/** A thumbnail-sized copy of a page canvas, to register with `rememberThumbnail` once the page URL exists. */
export function shrinkForThumbnail(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const scale = Math.min(1, THUMB_WIDTH / Math.max(1, canvas.width))
  const small = document.createElement('canvas')
  small.width = Math.max(1, Math.round(canvas.width * scale))
  small.height = Math.max(1, Math.round(canvas.height * scale))
  const ctx = small.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, small.width, small.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, small.width, small.height)
  return small
}

export function rememberThumbnail(imageUrl: string, small: HTMLCanvasElement): void {
  void remember(imageUrl, canvasToJpegUrl(small, 0.85)).catch(() => undefined)
}

const MAX_CONCURRENT_THUMBS = 2
let activeThumbs = 0
const thumbQueue: Array<() => void> = []

function pumpThumbQueue(): void {
  while (activeThumbs < MAX_CONCURRENT_THUMBS && thumbQueue.length > 0) {
    const next = thumbQueue.shift()
    if (next) next()
  }
}

function queuedMakeThumbnail(imageUrl: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    thumbQueue.push(() => {
      if (!thumbs.has(imageUrl)) {
        reject(new Error('cancelled'))
        pumpThumbQueue()
        return
      }
      activeThumbs += 1
      makeThumbnail(imageUrl, THUMB_WIDTH)
        .then(resolve, reject)
        .finally(() => {
          activeThumbs -= 1
          pumpThumbQueue()
        })
    })
    pumpThumbQueue()
  })
}

function thumbnailFor(imageUrl: string): Promise<string> {
  const existing = thumbs.get(imageUrl)
  if (existing) return existing
  const pending = queuedMakeThumbnail(imageUrl)
  return remember(imageUrl, pending)
}

export function forgetThumbnail(imageUrl: string): void {
  thumbs.delete(imageUrl)
  const url = ready.get(imageUrl)
  ready.delete(imageUrl)
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
}

export function useThumbnail(imageUrl: string): string | undefined {
  const [url, setUrl] = useState(() => ready.get(imageUrl))
  useEffect(() => {
    let alive = true
    const known = ready.get(imageUrl)
    setUrl(known)
    if (!known) {
      thumbnailFor(imageUrl).then(
        (next) => {
          if (alive) setUrl(next)
        },
        () => {
          if (alive) setUrl(imageUrl)
        }
      )
    }
    return () => {
      alive = false
    }
  }, [imageUrl])
  return url
}
