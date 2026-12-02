// Frozen copy of the OCR behavior shipped before the Korean accuracy fix.
// Used only as the "before" baseline of the self-test; do not import from the app.
import { rgbaToGray, resizeGray, padGray, encodePgm } from './build/entry.mjs'

function midY(box) {
  return box.y + box.height / 2
}

export function legacySameLine(a, b) {
  return Math.abs(midY(a) - midY(b)) <= Math.max(a.height, b.height) * 0.55
}

export function legacySortReadingOrder(words) {
  if (words.length <= 1) return words.slice()
  const sorted = words.slice().sort((a, b) => a.y - b.y || a.x - b.x)
  const lines = []
  for (const word of sorted) {
    const line = lines[lines.length - 1]
    if (!line) {
      lines.push([word])
      continue
    }
    if (line.some((item) => legacySameLine(item, word))) line.push(word)
    else lines.push([word])
  }
  for (const line of lines) line.sort((a, b) => a.x - b.x)
  return lines.flat()
}

export function legacyJoinWords(words) {
  if (words.length === 0) return ''
  let text = words[0].text
  for (let i = 1; i < words.length; i += 1) {
    const prev = words[i - 1]
    const cur = words[i]
    if (!legacySameLine(prev, cur)) {
      text += `\n${cur.text}`
      continue
    }
    const gap = cur.x - (prev.x + prev.width)
    const tight = gap <= Math.max(2, Math.min(prev.height, cur.height) * 0.18)
    text += tight ? cur.text : ` ${cur.text}`
  }
  return text
}

function boxFromBbox(bbox) {
  const box = bbox
  if (box.x0 == null || box.y0 == null || box.x1 == null || box.y1 == null) return null
  return {
    x: Math.min(box.x0, box.x1),
    y: Math.min(box.y0, box.y1),
    width: Math.max(4, Math.abs(box.x1 - box.x0)),
    height: Math.max(8, Math.abs(box.y1 - box.y0))
  }
}

function collectWords(data, minConfidence) {
  const words = []
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) {
          if (word.text.trim().length === 0 || word.confidence < minConfidence) continue
          const box = boxFromBbox(word.bbox)
          if (!box) continue
          words.push({ text: word.text, ...box })
        }
      }
    }
  }
  return words
}

function hangulCount(text) {
  let n = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3130 && c <= 0x318f) || (c >= 0x1100 && c <= 0x11ff)) n += 1
  }
  return n
}

function ocrScore(result) {
  return hangulCount(result.text) * 10 + result.words.length
}

export function legacyBinarize(gray) {
  const px = gray.data
  let min = 255
  let max = 0
  for (let i = 0; i < px.length; i += 1) {
    if (px[i] < min) min = px[i]
    if (px[i] > max) max = px[i]
  }
  const range = Math.max(1, max - min)
  const hist = new Uint32Array(256)
  const out = new Uint8ClampedArray(px.length)
  for (let i = 0; i < px.length; i += 1) {
    const stretched = ((px[i] - min) / range) * 255
    const contrast = Math.max(0, Math.min(255, Math.round((stretched - 128) * 1.35 + 128)))
    out[i] = contrast
    hist[contrast] += 1
  }
  const total = px.length
  let sum = 0
  for (let t = 0; t < 256; t += 1) sum += t * hist[t]
  let sumB = 0
  let wB = 0
  let maxVar = 0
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
    if (between > maxVar) {
      maxVar = between
      threshold = t
    }
  }
  for (let i = 0; i < out.length; i += 1) out[i] = out[i] > threshold ? 255 : 0
  return { width: gray.width, height: gray.height, data: out }
}

export function legacyPrepare(rgba) {
  const gray = rgbaToGray(rgba)
  const srcW = Math.max(1, gray.width)
  const srcH = Math.max(1, gray.height)
  const minSide = Math.min(srcW, srcH)
  const maxSide = Math.max(srcW, srcH)
  const targetMin = 2480
  const maxCanvas = 3600
  const pad = 16
  let scale = minSide < targetMin ? targetMin / minSide : 1
  if (maxSide * scale > maxCanvas) scale = maxCanvas / maxSide
  const innerW = Math.max(1, Math.round(srcW * scale))
  const innerH = Math.max(1, Math.round(srcH * scale))
  const resized = scale !== 1 ? resizeGray(gray, innerW, innerH, 'mitchell') : gray
  const canvas = padGray(resized, pad, 255)
  const bin = legacyBinarize(canvas)
  return { image: bin, scaleX: srcW / innerW, scaleY: srcH / innerH, pad, srcW, srcH }
}

async function runRecognize(worker, bytes, psm) {
  await worker.setParameters({
    tessedit_pageseg_mode: String(psm),
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
    tessedit_do_invert: '0'
  })
  const result = await worker.recognize(bytes, {}, { text: true, blocks: true, tsv: true })
  return { text: result.data.text ?? '', words: collectWords(result.data, 15) }
}

function mapWords(words, prepared) {
  return words.map((word) => ({
    text: word.text,
    x: (word.x - prepared.pad) * prepared.scaleX,
    y: (word.y - prepared.pad) * prepared.scaleY,
    width: Math.max(4, word.width * prepared.scaleX),
    height: Math.max(8, word.height * prepared.scaleY)
  }))
}

export async function legacyRecognize(worker, rgba) {
  const prepared = legacyPrepare(rgba)
  const bytes = encodePgm(prepared.image)
  const map = (r) => ({ text: r.text, words: mapWords(r.words, prepared) })
  let best = map(await runRecognize(worker, bytes, 6))
  if (ocrScore(best) < 8) {
    const auto = map(await runRecognize(worker, bytes, 3))
    if (ocrScore(auto) > ocrScore(best)) best = auto
  }
  if (best.words.length === 0) {
    const sparse = map(await runRecognize(worker, bytes, 11))
    if (ocrScore(sparse) > ocrScore(best)) best = sparse
  }
  return best
}

export function legacyLines(words) {
  const ordered = legacySortReadingOrder(words)
  const lines = []
  for (const word of ordered) {
    const last = lines[lines.length - 1]
    if (last && legacySameLine(last[last.length - 1], word)) last.push(word)
    else lines.push([word])
  }
  return lines.map((line) => ({
    text: legacyJoinWords(line),
    cy: line.reduce((s, w) => s + w.y + w.height / 2, 0) / line.length
  }))
}

