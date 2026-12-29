import { loadImage } from '../../src/renderer/src/lib/images'

/** Colours for text and signatures. With "직접" they fill two rows of six. */
export const PALETTE: [string, string][] = [
  ['검정', '#111827'],
  ['회색', '#6b7280'],
  ['갈색', '#7c4a21'],
  ['빨강', '#d92d3a'],
  ['분홍', '#d6336c'],
  ['주황', '#e8590c'],
  ['초록', '#15803d'],
  ['하늘', '#0284c7'],
  ['파랑', '#1d4ed8'],
  ['보라', '#7c3aed'],
  ['흰색', '#ffffff']
]

export type Hsl = [hue: number, saturation: number, lightness: number]

export function parseHex(text: string): string | null {
  const hex = text.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{6}$/.test(hex)) return `#${hex}`
  return null
}

const channels = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)

export function hexToHsl(hex: string): Hsl {
  const [r, g, b] = channels(hex)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return [0, 0, Math.round(l * 100)]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)]
}

export function hslToHex([h, s, l]: Hsl): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
  const part = (n: number): string => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0')
  }
  return `#${part(0)}${part(8)}${part(4)}`
}

/** Too light to read on white paper. */
export function isPale(hex: string): boolean {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) < 1.7
}

/** The last colour used, kept only on this device. */
export function lastColor(kind: 'text' | 'sign'): string {
  try {
    return parseHex(localStorage.getItem(`docuedit.mobile.${kind}Color`) ?? '') ?? PALETTE[0][1]
  } catch {
    return PALETTE[0][1]
  }
}

export function rememberColor(kind: 'text' | 'sign', color: string): void {
  try {
    localStorage.setItem(`docuedit.mobile.${kind}Color`, color)
  } catch {
    /* storage unavailable */
  }
}

/** Repaints a drawing in one colour. Its transparency, and so its smooth edges, stay as they were. */
export async function recolour(dataUrl: string, color: string): Promise<string> {
  const image = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스를 사용할 수 없습니다.')
  ctx.drawImage(image, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}
