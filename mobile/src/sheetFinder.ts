import { loadImage } from '../../src/renderer/src/lib/images'
import type { Pt, QuadCorners } from '../../src/renderer/src/lib/scanEnhance'

// Finds a sheet of paper in a photo: four straight lines where the colour steps from desk to paper.
// Printed rules are thin, so both sides of them look alike and they do not count as such a step.

const EDGE = 400
const MIN_AREA = 0.15

/** A line given by its offset at the start and at the end of the other axis. */
interface Line {
  a: number
  b: number
  border: boolean
}

const soft = (step: number): number => Math.max(0, Math.min(1, (step - 7) / 20))

/** True for a quadrilateral without dents or crossed sides, going clockwise from the top left. */
export function isConvex(c: QuadCorners, least = 0.002): boolean {
  return c.every((p, i) => {
    const q = c[(i + 1) % 4]
    const r = c[(i + 2) % 4]
    return (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x) > least
  })
}

export async function findSheet(imageUrl: string): Promise<QuadCorners | null> {
  const image = await loadImage(imageUrl)
  const scale = Math.min(1, EDGE / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return sheetIn(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
}

function sheetIn(data: Uint8ClampedArray, w: number, h: number): QuadCorners | null {
  if (w < 80 || h < 80) return null
  // Running sums give the mean colour of any small box at once.
  const sums = [0, 1, 2].map((channel) => {
    const s = new Float64Array((w + 1) * (h + 1))
    for (let y = 0; y < h; y += 1) {
      let row = 0
      for (let x = 0; x < w; x += 1) {
        row += data[(y * w + x) * 4 + channel]
        s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row
      }
    }
    return s
  })
  const mean = (s: Float64Array, x1: number, y1: number, x2: number, y2: number): number => {
    const l = Math.max(0, x1)
    const t = Math.max(0, y1)
    const r = Math.min(w, x2 + 1)
    const b = Math.min(h, y2 + 1)
    if (r <= l || b <= t) return NaN
    return (s[b * (w + 1) + r] - s[t * (w + 1) + r] - s[b * (w + 1) + l] + s[t * (w + 1) + l]) / ((r - l) * (b - t))
  }
  /** Colour step across each pixel, near..far pixels away, and how much brighter the right or lower side is. */
  const steps = (across: boolean, near: number, far: number): { size: Float32Array; rise: Float32Array } => {
    const size = new Float32Array(w * h)
    const rise = new Float32Array(w * h)
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let square = 0
        let up = 0
        for (const s of sums) {
          const before = across ? mean(s, x - far, y - 1, x - near, y + 1) : mean(s, x - 1, y - far, x + 1, y - near)
          const after = across ? mean(s, x + near, y - 1, x + far, y + 1) : mean(s, x - 1, y + near, x + 1, y + far)
          const d = after - before
          square += d * d
          up += d
        }
        const i = y * w + x
        size[i] = Number.isFinite(square) ? Math.sqrt(square / 3) : 0
        rise[i] = Number.isFinite(up) ? up / 3 : 0
      }
    }
    return { size, rise }
  }
  const upright = steps(true, 2, 4)
  const level = steps(false, 2, 4)
  const at = (map: Float32Array, x: number, y: number): number => {
    const px = Math.round(x)
    const py = Math.round(y)
    return px < 0 || py < 0 || px >= w || py >= h ? 0 : map[py * w + px]
  }

  const lines = (across: boolean): Line[] => {
    const span = across ? w : h
    const length = across ? h : w
    const map = across ? upright.size : level.size
    const lean = Math.round(length * 0.45)
    const samples = 48
    const found: (Line & { score: number })[] = []
    for (let a = -Math.round(span * 0.25); a < span * 1.25; a += 2) {
      for (let b = a - lean; b <= a + lean; b += 2) {
        if (b < -span * 0.25 || b > span * 1.25) continue
        let score = 0
        for (let i = 0; i < samples; i += 1) {
          const t = (i + 0.5) / samples
          const off = a + (b - a) * t
          score += soft(across ? at(map, off, t * length) : at(map, t * length, off))
        }
        if (score > samples * 0.2) found.push({ a, b, border: false, score })
      }
    }
    found.sort((p, q) => q.score - p.score)
    const kept: Line[] = []
    for (const line of found) {
      if (kept.length >= 14) break
      if (kept.every((k) => Math.abs(k.a - line.a) + Math.abs(k.b - line.b) > 26)) kept.push(line)
    }
    return [...kept, { a: 0, b: 0, border: true }, { a: span - 1, b: span - 1, border: true }]
  }

  /** Where an upright line (x changes along y) meets a level one (y changes along x). */
  const meet = (u: Line, l: Line): Pt => {
    const m = (u.b - u.a) / (h - 1)
    const n = (l.b - l.a) / (w - 1)
    const x = (u.a + m * l.a) / (1 - m * n)
    return { x, y: l.a + n * x }
  }

  /** Share of a side lying on a colour step, and share where the sheet's side of it is the brighter one. */
  const side = (p: Pt, q: Pt, across: boolean, inward: 1 | -1): { support: number; bright: number } => {
    const { size, rise } = across ? upright : level
    let support = 0
    let bright = 0
    const samples = 40
    for (let i = 0; i < samples; i += 1) {
      const t = 0.04 + (0.92 * (i + 0.5)) / samples
      const x = p.x + (q.x - p.x) * t
      const y = p.y + (q.y - p.y) * t
      support += soft(at(size, x, y))
      if (at(rise, x, y) * inward > 2) bright += 1
    }
    return { support: support / samples, bright: bright / samples }
  }

  const uprights = lines(true)
  const levels = lines(false)
  const diagonal = Math.hypot(w, h)
  let best: { score: number; corners: QuadCorners; borders: boolean[] } | null = null
  for (const left of uprights) {
    for (const right of uprights) {
      if (right.a + right.b - left.a - left.b < w * 0.5) continue
      for (const top of levels) {
        for (const bottom of levels) {
          if (bottom.a + bottom.b - top.a - top.b < h * 0.5) continue
          const borders = [top.border, right.border, bottom.border, left.border]
          // One side may run off the photo; with more than that there is nothing left to be sure about.
          if (borders.filter(Boolean).length > 1) continue
          const corners: QuadCorners = [meet(left, top), meet(right, top), meet(right, bottom), meet(left, bottom)]
          if (corners.some((c) => c.x < -w * 0.02 || c.y < -h * 0.02 || c.x > w * 1.02 || c.y > h * 1.02)) continue
          const [tl, tr, br, bl] = corners
          const area = Math.abs((br.x - tl.x) * (bl.y - tr.y) - (bl.x - tr.x) * (br.y - tl.y)) / 2 / (w * h)
          if (area < MIN_AREA) continue
          const sides = [Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(br.x - tr.x, br.y - tr.y), Math.hypot(br.x - bl.x, br.y - bl.y), Math.hypot(bl.x - tl.x, bl.y - tl.y)]
          if (Math.min(...sides) < diagonal * 0.15) continue
          if (Math.min(sides[0] / sides[2], sides[2] / sides[0]) < 0.6 || Math.min(sides[1] / sides[3], sides[3] / sides[1]) < 0.6) continue
          const square = corners.every((c, i) => {
            const p = corners[(i + 3) % 4]
            const n = corners[(i + 1) % 4]
            const cos = ((p.x - c.x) * (n.x - c.x) + (p.y - c.y) * (n.y - c.y)) / (Math.hypot(p.x - c.x, p.y - c.y) * Math.hypot(n.x - c.x, n.y - c.y))
            return Math.abs(cos) < 0.42
          })
          if (!square) continue
          const seen = [side(tl, tr, false, 1), side(tr, br, true, -1), side(bl, br, false, -1), side(tl, bl, true, 1)].filter((_, i) => !borders[i])
          const least = Math.min(...seen.map((s) => s.support))
          const usual = seen.reduce((sum, s) => sum + s.support, 0) / seen.length
          if (least < 0.45 || usual < 0.62) continue
          const bright = seen.reduce((sum, s) => sum + s.bright, 0) / seen.length
          const score = (usual * 0.6 + least * 0.4) * (0.55 + 0.45 * Math.sqrt(area)) * (bright > 0.6 ? 1 : 0.85) * (seen.length < 4 ? 0.8 : 1)
          if (!best || score > best.score) best = { score, corners, borders }
        }
      }
    }
  }
  if (!best) return null

  // The lines so far are good to a few pixels; move the corners to where the step is sharpest.
  // First on the wide step map, which still sees the edge from a few pixels away, then on the narrow one.
  const wide = [upright.size, level.size]
  const narrow = [steps(true, 1, 1).size, steps(false, 1, 1).size]
  const sharpness = (c: QuadCorners, maps: Float32Array[]): number => {
    let total = 0
    for (let i = 0; i < 4; i += 1) {
      const p = c[i]
      const q = c[(i + 1) % 4]
      const map = maps[i % 2 ? 0 : 1]
      for (let k = 0; k < 60; k += 1) {
        const t = 0.03 + (0.94 * k) / 59
        total += Math.min(90, at(map, p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t))
      }
    }
    return total
  }
  const corners = best.corners.map((c) => ({ ...c })) as QuadCorners
  const start = best.corners
  for (const [move, maps] of [[2, wide], [1, wide], [1, narrow], [0.5, narrow]] as [number, Float32Array[]][]) {
    let now = sharpness(corners, maps)
    for (let round = 0; round < 6; round += 1) {
      let better = false
      for (const [k, corner] of corners.entries()) {
        for (const [dx, dy] of [[move, 0], [-move, 0], [0, move], [0, -move]]) {
          corner.x += dx
          corner.y += dy
          // Never far from the line that was found: text and rules inside the page would pull it in.
          const near = Math.hypot(corner.x - start[k].x, corner.y - start[k].y) <= 7
          const next = near ? sharpness(corners, maps) : -1
          if (next > now) {
            now = next
            better = true
          } else {
            corner.x -= dx
            corner.y -= dy
          }
        }
      }
      if (!better) break
    }
  }
  // A hair inside the paper, so no line of desk is left along the edge.
  const middle = { x: corners.reduce((s, c) => s + c.x, 0) / 4, y: corners.reduce((s, c) => s + c.y, 0) / 4 }
  const inside = corners.map((c) => ({
    x: Math.max(0, Math.min(1, (c.x + (middle.x - c.x) * 0.006 + 0.5) / w)),
    y: Math.max(0, Math.min(1, (c.y + (middle.y - c.y) * 0.006 + 0.5) / h))
  })) as QuadCorners
  if (!isConvex(inside)) return null
  // Practically the whole photo: nothing to cut away or straighten.
  const whole = [[0, 0], [1, 0], [1, 1], [0, 1]]
  if (inside.every((c, i) => Math.hypot(c.x - whole[i][0], c.y - whole[i][1]) < 0.025)) return null
  return inside
}
