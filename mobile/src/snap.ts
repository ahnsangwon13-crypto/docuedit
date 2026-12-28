import { loadImage } from '../../src/renderer/src/lib/images'
import { fitMasksToInk } from '../../src/renderer/src/lib/maskFit'
import { sameLine } from '../../src/renderer/src/lib/ocrSelect'
import { textEm } from '../../src/renderer/src/lib/piiMask'
import type { OcrWord, PageItem } from '../../src/renderer/src/types'

/** Finger path in page units (a line of ordinary text is about 25 high). */
export type Stroke = [number, number][]
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Width of the highlight under the finger, in page units. */
export const RUB_WIDTH = 34

function clampBox(page: PageItem, left: number, top: number, right: number, bottom: number): Box {
  const x = Math.max(0, left)
  const y = Math.max(0, top)
  return { x, y, width: Math.min(page.width, right) - x, height: Math.min(page.height, bottom) - y }
}

function bounds(points: Stroke): { left: number; top: number; right: number; bottom: number } {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }
}

/** A plain box around everything rubbed, for photos, stamps and text that was not recognized. */
export function strokeBox(page: PageItem, points: Stroke): Box {
  const b = bounds(points)
  const r = RUB_WIDTH / 2
  return clampBox(page, b.left - r, b.top - r, b.right + r, b.bottom + r)
}

function resample(points: Stroke): Stroke {
  const out: Stroke = [points[0]]
  for (let i = 1; i < points.length; i += 1) {
    const [ax, ay] = points[i - 1]
    const [bx, by] = points[i]
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 3))
    for (let s = 1; s <= steps; s += 1) out.push([ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps])
  }
  return out
}

interface Hit {
  word: OcrWord
  left: number
  right: number
  weight: number
}

/** The part of a word that was rubbed, widened to whole characters. */
function hitWord(word: OcrWord, path: Stroke, reach: number): Hit | null {
  const over = path.filter(
    ([x, y]) => y >= word.y - reach && y <= word.y + word.height + reach && x >= word.x - 6 && x <= word.x + word.width + 6
  )
  if (!over.length) return null
  const from = Math.min(...over.map(([x]) => x)) - 4
  const to = Math.max(...over.map(([x]) => x)) + 4
  const chars = [...word.text]
  const unit = word.width / Math.max(0.1, textEm(word.text))
  const edges = [word.x]
  for (const ch of chars) edges.push(edges[edges.length - 1] + textEm(ch) * unit)
  const rubbed = chars.map((_, i) => Math.min(to, edges[i + 1]) - Math.max(from, edges[i]) >= (edges[i + 1] - edges[i]) * 0.3)
  let first = rubbed.indexOf(true)
  let last = rubbed.lastIndexOf(true)
  if (first < 0) return null
  // People mask the back half of a resident number: give it exactly those seven digits.
  const number = word.text.match(/\d{6}[-–—~·.]?(\d{7})(?!\d)/)
  const back = number ? word.text.indexOf(number[0]) + number[0].length - 7 : -1
  if (back >= 0 && first >= back - 3 && last >= back + 3 && last <= back + 7) {
    first = back
    last = Math.max(last, back + 6)
  } else if (last - first + 1 >= chars.length * 0.7) {
    first = 0
    last = chars.length - 1
  }
  // Brushing the colon of a label is not a wish to mask it.
  if (!/[\p{L}\p{N}]/u.test(chars.slice(first, last + 1).join(''))) return null
  // Glyph positions are estimates, so reach a little past them inside a word.
  const slack = unit * 0.16
  return {
    word,
    left: first === 0 ? word.x : edges[first] - slack,
    right: last === chars.length - 1 ? word.x + word.width : edges[last + 1] + slack,
    weight: over.length
  }
}

/** True when the rubbed area holds marks that no recognized word explains, so a text-shaped box would miss them. */
async function hasOtherInk(page: PageItem, points: Stroke, words: OcrWord[], boxes: Box[]): Promise<boolean> {
  const b = bounds(points)
  const area = clampBox(page, b.left, b.top - 3, b.right, b.bottom + 3)
  if (area.width < 4 || area.height < 4) return false
  const image = await loadImage(page.imageUrl)
  const sx = image.naturalWidth / page.width
  const sy = image.naturalHeight / page.height
  const scale = Math.min(1, 700 / (Math.max(area.width, area.height) * sx))
  const w = Math.max(4, Math.round(area.width * sx * scale))
  const h = Math.max(4, Math.round(area.height * sy * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return true
  ctx.drawImage(image, area.x * sx, area.y * sy, area.width * sx, area.height * sy, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  const gray = new Uint8Array(w * h)
  for (let i = 0; i < gray.length; i += 1) gray[i] = (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10
  const paper = gray.slice().sort()[Math.floor(gray.length * 0.6)]
  const known = [...boxes, ...words].map((k) => ({
    left: ((k.x - 4 - area.x) / area.width) * w,
    right: ((k.x + k.width + 4 - area.x) / area.width) * w,
    top: ((k.y - 4 - area.y) / area.height) * h,
    bottom: ((k.y + k.height + 4 - area.y) / area.height) * h
  }))
  const dark = (x: number, y: number): boolean => gray[y * w + x] < paper - 45
  // Table rules cross the whole area; they are not text.
  const ruleRow = Array.from({ length: h }, (_, y) => {
    let n = 0
    for (let x = 0; x < w; x += 1) if (dark(x, y)) n += 1
    return n > w * 0.7
  })
  const ruleColumn = Array.from({ length: w }, (_, x) => {
    let n = 0
    for (let y = 0; y < h; y += 1) if (dark(x, y)) n += 1
    return n > h * 0.85
  })
  let other = 0
  for (let y = 0; y < h; y += 1) {
    if (ruleRow[y]) continue
    for (let x = 0; x < w; x += 1) {
      if (ruleColumn[x] || !dark(x, y)) continue
      if (!known.some((k) => x >= k.left && x <= k.right && y >= k.top && y <= k.bottom)) other += 1
    }
  }
  return other > w * h * 0.012
}

/** Straight boxes, one per line of text, around the characters a finger stroke went over. */
export async function snapStroke(page: PageItem, points: Stroke, words: OcrWord[]): Promise<Box[]> {
  const path = resample(points)
  const find = (reach: number): Hit[] => words.map((word) => hitWord(word, path, reach)).filter((hit): hit is Hit => Boolean(hit))
  let hits = find(2)
  if (!hits.length) hits = find(14)
  if (!hits.length) return [strokeBox(page, points)]

  const lines: Hit[][] = []
  for (const hit of hits.sort((a, b) => a.word.x - b.word.x)) {
    const line = lines.find((items) => sameLine(items[items.length - 1].word, hit.word))
    if (line) line.push(hit)
    else lines.push([hit])
  }
  // A shaky finger strays into the next line; only lines it really went along count.
  const weight = (line: Hit[]): number => line.reduce((sum, hit) => sum + hit.weight, 0)
  const most = Math.max(...lines.map(weight))
  const boxes = lines
    .filter((line) => weight(line) >= most * 0.35)
    .map((line) => {
      const top = Math.min(...line.map((hit) => hit.word.y))
      const bottom = Math.max(...line.map((hit) => hit.word.y + hit.word.height))
      const pad = Math.max(2, (bottom - top) * 0.1)
      return clampBox(page, Math.min(...line.map((hit) => hit.left)) - pad, top - pad, Math.max(...line.map((hit) => hit.right)) + pad, bottom + pad)
    })
  if (!(await hasOtherInk(page, points, words, boxes))) return fitMasksToInk(page.imageUrl, page.width, page.height, boxes)

  const whole = [...boxes, strokeBox(page, points)]
  return [
    clampBox(
      page,
      Math.min(...whole.map((b) => b.x)),
      Math.min(...whole.map((b) => b.y)),
      Math.max(...whole.map((b) => b.x + b.width)),
      Math.max(...whole.map((b) => b.y + b.height))
    )
  ]
}
