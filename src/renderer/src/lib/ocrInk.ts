import type { GrayImage } from './ocrImage'
import { histogram, otsuThreshold } from './ocrImage'

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface InkRun {
  start: number
  end: number
}

export interface LineInk {
  x0: number
  y0: number
  width: number
  height: number
  cols: Uint16Array
  rows: Uint16Array
  threshold: number
  top: number
  bottom: number
  textHeight: number
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

export function cropThreshold(gray: GrayImage, x0: number, y0: number, x1: number, y1: number): number {
  const hist = new Uint32Array(256)
  let total = 0
  for (let y = y0; y < y1; y += 1) {
    const row = y * gray.width
    for (let x = x0; x < x1; x += 1) {
      hist[gray.data[row + x]] += 1
      total += 1
    }
  }
  if (total === 0) return 128
  let acc = 0
  let p2 = 0
  let p60 = 255
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v]
    if (acc >= total * 0.02 && p2 === 0) p2 = v
    if (acc >= total * 0.6) {
      p60 = v
      break
    }
  }
  const otsu = otsuThreshold(hist, total)
  const mid = (p2 + p60) / 2
  return clamp(Math.round(Math.min(otsu, (otsu + mid) / 2 + 12)), 60, 215)
}

export function measureLineInk(gray: GrayImage, box: Box, padX: number, padY: number): LineInk | null {
  const x0 = clamp(Math.floor(box.x0 - padX), 0, gray.width - 1)
  const x1 = clamp(Math.ceil(box.x1 + padX), x0 + 1, gray.width)
  const y0 = clamp(Math.floor(box.y0 - padY), 0, gray.height - 1)
  const y1 = clamp(Math.ceil(box.y1 + padY), y0 + 1, gray.height)
  const width = x1 - x0
  const height = y1 - y0
  if (width < 2 || height < 2) return null
  const threshold = cropThreshold(gray, x0, y0, x1, y1)
  const cols = new Uint16Array(width)
  const rows = new Uint16Array(height)
  for (let y = 0; y < height; y += 1) {
    const row = (y0 + y) * gray.width + x0
    for (let x = 0; x < width; x += 1) {
      if (gray.data[row + x] < threshold) {
        rows[y] += 1
        cols[x] += 1
      }
    }
  }
  const rowLimit = Math.max(3, width * 0.01)
  let top = 0
  let bottom = height - 1
  while (top < height - 1 && rows[top] < rowLimit) top += 1
  while (bottom > top && rows[bottom] < rowLimit) bottom -= 1
  return { x0, y0, width, height, cols, rows, threshold, top, bottom, textHeight: bottom - top + 1 }
}

export function gapRuns(ink: LineInk, maxInkPerColumn = 0): InkRun[] {
  const runs: InkRun[] = []
  let first = 0
  while (first < ink.width && ink.cols[first] <= maxInkPerColumn) first += 1
  let last = ink.width - 1
  while (last > first && ink.cols[last] <= maxInkPerColumn) last -= 1
  let start = -1
  for (let x = first; x <= last; x += 1) {
    const empty = ink.cols[x] <= maxInkPerColumn
    if (empty && start < 0) start = x
    if (!empty && start >= 0) {
      runs.push({ start: ink.x0 + start, end: ink.x0 + x })
      start = -1
    }
  }
  return runs
}

function isGridColumn(colInk: number, height: number): boolean {
  return colInk > height * 0.72
}

function isGridRow(rowInk: number, width: number): boolean {
  return rowInk > width * 0.72
}

/** Shrink a recognition box onto the glyphs inside it, ignoring table rules. */
export function tightenBoxToInk(gray: GrayImage, box: Box): Box {
  const x0 = clamp(Math.floor(box.x0), 0, gray.width - 1)
  const x1 = clamp(Math.ceil(box.x1), x0 + 1, gray.width)
  const y0 = clamp(Math.floor(box.y0), 0, gray.height - 1)
  const y1 = clamp(Math.ceil(box.y1), y0 + 1, gray.height)
  const width = x1 - x0
  const height = y1 - y0
  if (width < 2 || height < 2) return box

  const sample = Math.max(1, Math.floor(Math.min(width, height) / 40))
  const hist = new Uint32Array(256)
  let total = 0
  for (let y = y0; y < y1; y += sample) {
    const row = y * gray.width
    for (let x = x0; x < x1; x += sample) {
      hist[gray.data[row + x]] += 1
      total += 1
    }
  }
  if (total < 8) return box
  let acc = 0
  let paper = 255
  for (let v = 255; v >= 0; v -= 1) {
    acc += hist[v]
    if (acc >= total * 0.45) {
      paper = v
      break
    }
  }
  const inkAt = paper - 28

  const colInk = new Uint16Array(width)
  const rowInk = new Uint16Array(height)
  for (let y = 0; y < height; y += 1) {
    const row = (y0 + y) * gray.width + x0
    for (let x = 0; x < width; x += 1) {
      if (gray.data[row + x] < inkAt) {
        colInk[x] += 1
        rowInk[y] += 1
      }
    }
  }

  let minX = width
  let maxX = -1
  let minY = height
  let maxY = -1
  let count = 0
  for (let y = 0; y < height; y += 1) {
    if (isGridRow(rowInk[y], width)) continue
    const row = (y0 + y) * gray.width + x0
    for (let x = 0; x < width; x += 1) {
      if (isGridColumn(colInk[x], height)) continue
      if (gray.data[row + x] >= inkAt) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      count += 1
    }
  }
  if (count < 4 || maxX < minX || maxY < minY) return box
  const pad = 1
  return {
    x0: x0 + Math.max(0, minX - pad),
    y0: y0 + Math.max(0, minY - pad),
    x1: x0 + Math.min(width, maxX + 1 + pad),
    y1: y0 + Math.min(height, maxY + 1 + pad)
  }
}

export function inkExtent(ink: LineInk, maxInkPerColumn = 0): InkRun | null {
  let first = 0
  while (first < ink.width && ink.cols[first] <= maxInkPerColumn) first += 1
  let last = ink.width - 1
  while (last > first && ink.cols[last] <= maxInkPerColumn) last -= 1
  if (first >= ink.width || last < first) return null
  return { start: ink.x0 + first, end: ink.x0 + last + 1 }
}

export { histogram }
