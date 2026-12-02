export interface GrayImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface PixelImage {
  width: number
  height: number
  data: ArrayLike<number>
}

export type ResizeKernel = 'bilinear' | 'mitchell' | 'catmull' | 'lanczos3'

export function rgbaToGray(src: PixelImage): GrayImage {
  const { width, height } = src
  const out = new Uint8ClampedArray(width * height)
  const px = src.data
  for (let i = 0, j = 0; j < out.length; i += 4, j += 1) {
    const a = px[i + 3] / 255
    const r = px[i] * a + 255 * (1 - a)
    const g = px[i + 1] * a + 255 * (1 - a)
    const b = px[i + 2] * a + 255 * (1 - a)
    out[j] = r * 0.299 + g * 0.587 + b * 0.114 + 0.5
  }
  return { width, height, data: out }
}

function sinc(x: number): number {
  if (x === 0) return 1
  const p = Math.PI * x
  return Math.sin(p) / p
}

function cubic(x: number, b: number, c: number): number {
  const ax = Math.abs(x)
  if (ax < 1) {
    return ((12 - 9 * b - 6 * c) * ax * ax * ax + (-18 + 12 * b + 6 * c) * ax * ax + (6 - 2 * b)) / 6
  }
  if (ax < 2) {
    return ((-b - 6 * c) * ax * ax * ax + (6 * b + 30 * c) * ax * ax + (-12 * b - 48 * c) * ax + (8 * b + 24 * c)) / 6
  }
  return 0
}

function kernelOf(kind: ResizeKernel): { support: number; fn: (x: number) => number } {
  switch (kind) {
    case 'bilinear':
      return { support: 1, fn: (x) => Math.max(0, 1 - Math.abs(x)) }
    case 'mitchell':
      return { support: 2, fn: (x) => cubic(x, 1 / 3, 1 / 3) }
    case 'catmull':
      return { support: 2, fn: (x) => cubic(x, 0, 0.5) }
    default:
      return { support: 3, fn: (x) => (Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0) }
  }
}

interface Weights {
  start: Int32Array
  count: Int32Array
  stride: number
  values: Float32Array
}

function buildWeights(srcLen: number, dstLen: number, kind: ResizeKernel): Weights {
  const { support: baseSupport, fn } = kernelOf(kind)
  const scale = srcLen / dstLen
  const filterScale = Math.max(1, scale)
  const support = baseSupport * filterScale
  const stride = Math.ceil(support) * 2 + 2
  const start = new Int32Array(dstLen)
  const count = new Int32Array(dstLen)
  const values = new Float32Array(dstLen * stride)
  for (let i = 0; i < dstLen; i += 1) {
    const center = (i + 0.5) * scale
    let lo = Math.floor(center - support + 0.5)
    let hi = Math.floor(center + support + 0.5)
    if (lo < 0) lo = 0
    if (hi > srcLen) hi = srcLen
    const n = Math.max(1, hi - lo)
    let sum = 0
    for (let k = 0; k < n; k += 1) {
      const w = fn((lo + k - center + 0.5) / filterScale)
      values[i * stride + k] = w
      sum += w
    }
    if (sum === 0) {
      values[i * stride] = 1
      sum = 1
    }
    for (let k = 0; k < n; k += 1) values[i * stride + k] /= sum
    start[i] = Math.min(lo, srcLen - 1)
    count[i] = n
  }
  return { start, count, stride, values }
}

export function resizeGray(src: GrayImage, dstW: number, dstH: number, kind: ResizeKernel = 'lanczos3'): GrayImage {
  const w = Math.max(1, Math.round(dstW))
  const h = Math.max(1, Math.round(dstH))
  if (w === src.width && h === src.height) return { width: w, height: h, data: new Uint8ClampedArray(src.data) }

  const hw = buildWeights(src.width, w, kind)
  const vw = buildWeights(src.height, h, kind)
  const tmp = new Float32Array(w * src.height)
  const s = src.data
  for (let y = 0; y < src.height; y += 1) {
    const row = y * src.width
    const outRow = y * w
    for (let x = 0; x < w; x += 1) {
      const from = hw.start[x]
      const n = hw.count[x]
      const base = x * hw.stride
      let acc = 0
      for (let k = 0; k < n; k += 1) acc += s[row + from + k] * hw.values[base + k]
      tmp[outRow + x] = acc
    }
  }
  const out = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y += 1) {
    const from = vw.start[y]
    const n = vw.count[y]
    const base = y * vw.stride
    const outRow = y * w
    for (let x = 0; x < w; x += 1) {
      let acc = 0
      for (let k = 0; k < n; k += 1) acc += tmp[(from + k) * w + x] * vw.values[base + k]
      out[outRow + x] = acc + 0.5
    }
  }
  return { width: w, height: h, data: out }
}

export function padGray(src: GrayImage, pad: number, fill = 255): GrayImage {
  if (pad <= 0) return src
  const w = src.width + pad * 2
  const h = src.height + pad * 2
  const out = new Uint8ClampedArray(w * h)
  out.fill(fill)
  for (let y = 0; y < src.height; y += 1) {
    out.set(src.data.subarray(y * src.width, (y + 1) * src.width), (y + pad) * w + pad)
  }
  return { width: w, height: h, data: out }
}

export function encodePgm(img: GrayImage): Uint8Array {
  const header = `P5\n${img.width} ${img.height}\n255\n`
  const out = new Uint8Array(header.length + img.data.length)
  for (let i = 0; i < header.length; i += 1) out[i] = header.charCodeAt(i)
  out.set(img.data, header.length)
  return out
}

export function histogram(img: GrayImage): Uint32Array {
  const hist = new Uint32Array(256)
  const d = img.data
  for (let i = 0; i < d.length; i += 1) hist[d[i]] += 1
  return hist
}

export function percentileFromHistogram(hist: Uint32Array, total: number, p: number): number {
  const target = total * p
  let acc = 0
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v]
    if (acc >= target) return v
  }
  return 255
}

export function otsuThreshold(hist: Uint32Array, total: number): number {
  let sum = 0
  for (let t = 0; t < 256; t += 1) sum += t * hist[t]
  let sumB = 0
  let wB = 0
  let best = 0
  let threshold = 127
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}
