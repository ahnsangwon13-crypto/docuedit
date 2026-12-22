import { canvasToJpegUrl, loadImage } from './images'

export type ScanFilter = 'none' | 'document' | 'bw'

export interface Pt {
  x: number
  y: number
}

export type QuadCorners = [Pt, Pt, Pt, Pt]

export interface ScanOptions {
  filter: ScanFilter
  /** Brightness offset in -40..+40 */
  brightness: number
  /** Contrast offset in -40..+40 */
  contrast: number
  /** Four normalized [0..1, 0..1] corners: TL, TR, BR, BL. */
  corners?: QuadCorners
}

export const DEFAULT_CORNERS: QuadCorners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 }
]

const FINAL_MAX_EDGE = 3000

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v
}

function isDefaultCorners(corners?: QuadCorners): boolean {
  if (!corners) return true
  for (let i = 0; i < 4; i += 1) {
    if (
      Math.abs(corners[i].x - DEFAULT_CORNERS[i].x) > 1e-4 ||
      Math.abs(corners[i].y - DEFAULT_CORNERS[i].y) > 1e-4
    ) {
      return false
    }
  }
  return true
}

/**
 * Solves for the 3x3 projective homography H mapping `from` points -> `to` points
 * via 8x8 Gaussian elimination with partial pivoting. Returns [h0..h8] with h8 = 1.
 */
export function solveHomography(from: QuadCorners, to: QuadCorners): number[] {
  const A: number[][] = []
  const b: number[] = []

  for (let i = 0; i < 4; i += 1) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(v)
  }

  const n = 8
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col
    let maxAbs = Math.abs(A[col][col])
    for (let row = col + 1; row < n; row += 1) {
      const abs = Math.abs(A[row][col])
      if (abs > maxAbs) {
        maxAbs = abs
        pivotRow = row
      }
    }
    if (maxAbs < 1e-12) {
      return [1, 0, 0, 0, 1, 0, 0, 0, 1]
    }
    if (pivotRow !== col) {
      const tmpRow = A[col]
      A[col] = A[pivotRow]
      A[pivotRow] = tmpRow
      const tmpB = b[col]
      b[col] = b[pivotRow]
      b[pivotRow] = tmpB
    }

    const pivot = A[col][col]
    for (let j = col; j < n; j += 1) A[col][j] /= pivot
    b[col] /= pivot

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue
      const factor = A[row][col]
      if (factor === 0) continue
      for (let j = col; j < n; j += 1) A[row][j] -= factor * A[col][j]
      b[row] -= factor * b[col]
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1]
}

function warpPerspective(
  image: HTMLImageElement,
  corners: QuadCorners,
  maxEdge: number
): HTMLCanvasElement {
  const sw = image.naturalWidth
  const sh = image.naturalHeight

  // Draw source into a reasonably sized working canvas so huge 12MP photos warp quickly
  const srcScale = Math.min(1, (maxEdge * 1.4) / Math.max(sw, sh))
  const rw = Math.max(1, Math.round(sw * srcScale))
  const rh = Math.max(1, Math.round(sh * srcScale))
  const srcCanvas = document.createElement('canvas')
  srcCanvas.width = rw
  srcCanvas.height = rh
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })
  if (!srcCtx) throw new Error('캔버스를 사용할 수 없습니다.')
  srcCtx.drawImage(image, 0, 0, rw, rh)
  const srcImg = srcCtx.getImageData(0, 0, rw, rh)
  const sData = srcImg.data

  const srcPts: QuadCorners = [
    { x: corners[0].x * (rw - 1), y: corners[0].y * (rh - 1) },
    { x: corners[1].x * (rw - 1), y: corners[1].y * (rh - 1) },
    { x: corners[2].x * (rw - 1), y: corners[2].y * (rh - 1) },
    { x: corners[3].x * (rw - 1), y: corners[3].y * (rh - 1) }
  ]

  // Compute output dimensions from quad edge lengths (preserving aspect ratio)
  const topW = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y)
  const botW = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y)
  const leftH = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y)
  const rightH = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y)

  let outW = Math.max(32, Math.round(Math.max(topW, botW) / srcScale))
  let outH = Math.max(32, Math.round(Math.max(leftH, rightH) / srcScale))
  const capScale = Math.min(1, maxEdge / Math.max(outW, outH))
  outW = Math.max(1, Math.round(outW * capScale))
  outH = Math.max(1, Math.round(outH * capScale))

  const dstPts: QuadCorners = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 }
  ]

  // Inverse homography: destination pixel -> source pixel
  const H = solveHomography(dstPts, srcPts)
  const h0 = H[0], h1 = H[1], h2 = H[2]
  const h3 = H[3], h4 = H[4], h5 = H[5]
  const h6 = H[6], h7 = H[7], h8 = H[8]

  const outCanvas = document.createElement('canvas')
  outCanvas.width = outW
  outCanvas.height = outH
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true })
  if (!outCtx) throw new Error('캔버스를 사용할 수 없습니다.')
  const dstImg = outCtx.createImageData(outW, outH)
  const dData = dstImg.data

  const maxSx = rw - 1
  const maxSy = rh - 1

  for (let y = 0; y < outH; y += 1) {
    const rowOff = y * outW * 4
    let numX = h1 * y + h2
    let numY = h4 * y + h5
    let den = h7 * y + h8
    for (let x = 0; x < outW; x += 1) {
      const invW = 1 / den
      const sx = numX * invW
      const sy = numY * invW
      const idx = rowOff + x * 4

      if (sx < 0 || sy < 0 || sx > maxSx || sy > maxSy) {
        dData[idx] = 255
        dData[idx + 1] = 255
        dData[idx + 2] = 255
        dData[idx + 3] = 255
      } else {
        const x0 = sx | 0
        const y0 = sy | 0
        const x1 = x0 < maxSx ? x0 + 1 : maxSx
        const y1 = y0 < maxSy ? y0 + 1 : maxSy
        const fx = sx - x0
        const fy = sy - y0
        const fx1 = 1 - fx
        const fy1 = 1 - fy

        const w00 = fx1 * fy1
        const w10 = fx * fy1
        const w01 = fx1 * fy
        const w11 = fx * fy

        const i00 = (y0 * rw + x0) * 4
        const i10 = (y0 * rw + x1) * 4
        const i01 = (y1 * rw + x0) * 4
        const i11 = (y1 * rw + x1) * 4

        dData[idx] = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11
        dData[idx + 1] =
          sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11
        dData[idx + 2] =
          sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11
        dData[idx + 3] = 255
      }

      numX += h0
      numY += h3
      den += h6
    }
  }

  outCtx.putImageData(dstImg, 0, 0)
  srcCanvas.width = 0
  srcCanvas.height = 0
  return outCanvas
}

function boxBlurRgba(data: Uint8ClampedArray, w: number, h: number, radius: number): void {
  const tmp = new Uint8ClampedArray(data.length)
  // Horizontal pass
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0, g = 0, b = 0, count = 0
      const x0 = Math.max(0, x - radius)
      const x1 = Math.min(w - 1, x + radius)
      for (let kx = x0; kx <= x1; kx += 1) {
        const i = (y * w + kx) * 4
        r += data[i]
        g += data[i + 1]
        b += data[i + 2]
        count += 1
      }
      const o = (y * w + x) * 4
      tmp[o] = r / count
      tmp[o + 1] = g / count
      tmp[o + 2] = b / count
      tmp[o + 3] = 255
    }
  }
  // Vertical pass
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0, g = 0, b = 0, count = 0
      const y0 = Math.max(0, y - radius)
      const y1 = Math.min(h - 1, y + radius)
      for (let ky = y0; ky <= y1; ky += 1) {
        const i = (ky * w + x) * 4
        r += tmp[i]
        g += tmp[i + 1]
        b += tmp[i + 2]
        count += 1
      }
      const o = (y * w + x) * 4
      data[o] = r / count
      data[o + 1] = g / count
      data[o + 2] = b / count
      data[o + 3] = 255
    }
  }
}

/**
 * Estimates local paper illumination by downscaling to ~1/16, taking local bright envelope
 * (dilation) + box blur so ink strokes vanish while lighting gradients remain, then upscaling.
 */
function estimateBackground(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const w = canvas.width
  const h = canvas.height
  const sw = Math.max(8, Math.round(w / 16))
  const sh = Math.max(8, Math.round(h / 16))

  const small = document.createElement('canvas')
  small.width = sw
  small.height = sh
  const sCtx = small.getContext('2d', { willReadFrequently: true })
  if (!sCtx) throw new Error('캔버스를 사용할 수 없습니다.')
  sCtx.imageSmoothingEnabled = true
  sCtx.imageSmoothingQuality = 'high'
  sCtx.drawImage(canvas, 0, 0, sw, sh)

  const img = sCtx.getImageData(0, 0, sw, sh)
  const d = img.data

  // 3x3 max filter pass to lift dark text blocks toward surrounding paper tone
  const dilated = new Uint8ClampedArray(d.length)
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      let mr = 0, mg = 0, mb = 0
      const y0 = Math.max(0, y - 1)
      const y1 = Math.min(sh - 1, y + 1)
      const x0 = Math.max(0, x - 1)
      const x1 = Math.min(sw - 1, x + 1)
      for (let ky = y0; ky <= y1; ky += 1) {
        for (let kx = x0; kx <= x1; kx += 1) {
          const idx = (ky * sw + kx) * 4
          if (d[idx] > mr) mr = d[idx]
          if (d[idx + 1] > mg) mg = d[idx + 1]
          if (d[idx + 2] > mb) mb = d[idx + 2]
        }
      }
      const o = (y * sw + x) * 4
      dilated[o] = mr
      dilated[o + 1] = mg
      dilated[o + 2] = mb
      dilated[o + 3] = 255
    }
  }
  d.set(dilated)

  const blurRadius = Math.max(2, Math.round(Math.min(sw, sh) / 24))
  boxBlurRgba(d, sw, sh, blurRadius)
  boxBlurRgba(d, sw, sh, blurRadius)
  sCtx.putImageData(img, 0, 0)

  const up = document.createElement('canvas')
  up.width = w
  up.height = h
  const uCtx = up.getContext('2d', { willReadFrequently: true })
  if (!uCtx) throw new Error('캔버스를 사용할 수 없습니다.')
  uCtx.imageSmoothingEnabled = true
  uCtx.imageSmoothingQuality = 'high'
  uCtx.drawImage(small, 0, 0, w, h)
  const bgData = uCtx.getImageData(0, 0, w, h).data

  small.width = 0
  small.height = 0
  up.width = 0
  up.height = 0
  return bgData
}

function applyToneAndFilter(canvas: HTMLCanvasElement, opts: ScanOptions): void {
  const { filter, brightness, contrast } = opts
  const needsTone = brightness !== 0 || contrast !== 0
  if (filter === 'none' && !needsTone) return

  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  const w = canvas.width
  const h = canvas.height
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data

  const bg = filter === 'document' || filter === 'bw' ? estimateBackground(canvas) : null
  const contrastFactor = Math.max(0.2, (100 + contrast * 1.6) / 100)
  const brightOffset = brightness * 2.2

  if (filter === 'document' && bg) {
    for (let i = 0; i < d.length; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        const bgVal = bg[i + c] > 40 ? bg[i + c] : 40
        let v = (d[i + c] / bgVal) * 250
        // Gentle white-clip so gray paper shadows snap cleanly to pure white
        if (v > 235) {
          v = 255
        } else {
          // Mild contrast boost keeping colored ink and stamps vivid
          v = (v - 128) * 1.12 + 128
        }
        if (needsTone) {
          v = (v - 128) * contrastFactor + 128 + brightOffset
        }
        d[i + c] = clampByte(v)
      }
      d[i + 3] = 255
    }
  } else if (filter === 'bw' && bg) {
    for (let i = 0; i < d.length; i += 4) {
      const r = (d[i] / (bg[i] > 40 ? bg[i] : 40)) * 250
      const g = (d[i + 1] / (bg[i + 1] > 40 ? bg[i + 1] : 40)) * 250
      const b = (d[i + 2] / (bg[i + 2] > 40 ? bg[i + 2] : 40)) * 250
      let lum = 0.299 * r + 0.587 * g + 0.114 * b
      // Adaptive contrast curve: crisp black text on pure white paper
      if (lum >= 216) {
        lum = 255
      } else if (lum <= 95) {
        lum = Math.max(0, lum * 0.45)
      } else {
        const t = (lum - 95) / (216 - 95)
        // Smoothstep S-curve
        const s = t * t * (3 - 2 * t)
        lum = 42 + s * (255 - 42)
      }
      if (needsTone) {
        lum = (lum - 128) * contrastFactor + 128 + brightOffset
      }
      const val = clampByte(lum)
      d[i] = val
      d[i + 1] = val
      d[i + 2] = val
      d[i + 3] = 255
    }
  } else if (needsTone) {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = clampByte((d[i] - 128) * contrastFactor + 128 + brightOffset)
      d[i + 1] = clampByte((d[i + 1] - 128) * contrastFactor + 128 + brightOffset)
      d[i + 2] = clampByte((d[i + 2] - 128) * contrastFactor + 128 + brightOffset)
      d[i + 3] = 255
    }
  }

  ctx.putImageData(img, 0, 0)
}

/**
 * Enhances a smartphone/scanner page image locally using optional 4-corner perspective warp,
 * shadow-removing document normalization or crisp B&W curve, and brightness/contrast adjustments.
 */
export async function enhancePageImage(
  imageUrl: string,
  opts: ScanOptions,
  previewMaxEdge?: number
): Promise<{ url: string; width: number; height: number }> {
  const image = await loadImage(imageUrl)
  const maxEdge = previewMaxEdge ? Math.max(120, previewMaxEdge) : FINAL_MAX_EDGE
  const useWarp = !isDefaultCorners(opts.corners)

  let canvas: HTMLCanvasElement
  if (useWarp && opts.corners) {
    canvas = warpPerspective(image, opts.corners, maxEdge)
  } else {
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
    const w = Math.max(1, Math.round(image.naturalWidth * scale))
    const h = Math.max(1, Math.round(image.naturalHeight * scale))
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, w, h)
  }

  try {
    applyToneAndFilter(canvas, opts)
    const quality = previewMaxEdge ? 0.86 : 0.94
    const url = await canvasToJpegUrl(canvas, quality)
    return { url, width: canvas.width, height: canvas.height }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
