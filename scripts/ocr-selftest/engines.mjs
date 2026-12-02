import { legacyRecognize, legacyLines, legacyBinarize } from './legacy.mjs'
import {
  rgbaToGray,
  resizeGray,
  padGray,
  encodePgm,
  histogram,
  percentileFromHistogram,
  recognizeGray,
  DEFAULT_ENGINE,
  sortReadingOrder,
  sameLine,
  joinWords
} from './build/entry.mjs'

function normalizeGray(gray) {
  const hist = histogram(gray)
  const total = gray.data.length
  const black = percentileFromHistogram(hist, total, 0.003)
  let white = 255
  let best = -1
  for (let v = 128; v < 256; v += 1) {
    let s = 0
    for (let k = -3; k <= 3; k += 1) s += hist[Math.max(0, Math.min(255, v + k))]
    if (s > best) {
      best = s
      white = v
    }
  }
  const lo = Math.min(black, white - 40)
  const span = Math.max(1, white - lo)
  const out = new Uint8ClampedArray(gray.data.length)
  for (let i = 0; i < out.length; i += 1) out[i] = ((gray.data[i] - lo) / span) * 255
  return { width: gray.width, height: gray.height, data: out }
}

function linesFromBlocks(data) {
  const lines = []
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.replace(/\s+/g, ' ').trim()
        if (!text) continue
        lines.push({ text, cy: (line.bbox.y0 + line.bbox.y1) / 2, conf: line.confidence })
      }
    }
  }
  return lines.sort((a, b) => a.cy - b.cy)
}

export function linesFromWords(words) {
  const ordered = sortReadingOrder(words)
  const groups = []
  for (const word of ordered) {
    const last = groups[groups.length - 1]
    if (last && sameLine(last[last.length - 1], word)) last.push(word)
    else groups.push([word])
  }
  return groups.map((g) => ({
    text: joinWords(g),
    cy: g.reduce((s, w) => s + w.y + w.height / 2, 0) / g.length
  }))
}

function configFrom(opts) {
  const cfg = { ...DEFAULT_ENGINE }
  for (const [key, value] of Object.entries(opts)) {
    if (!(key in cfg)) continue
    const current = cfg[key]
    if (typeof current === 'number') cfg[key] = Number(value)
    else if (typeof current === 'boolean') cfg[key] = value === '1' || value === 'true'
    else if (Array.isArray(current)) cfg[key] = String(value).split(':').filter(Boolean).map(Number)
    else cfg[key] = value
  }
  return cfg
}

export const ENGINES = {
  legacy: {
    langs: 'kor+eng',
    async run(worker, rgba) {
      const result = await legacyRecognize(worker, rgba)
      return { lines: legacyLines(result.words), words: result.words }
    }
  },

  exp: {
    langs: 'kor+eng',
    async run(worker, rgba, opts) {
      let gray = rgbaToGray(rgba)
      const scale = Number(opts.scale ?? 1)
      if (scale !== 1) {
        gray = resizeGray(gray, gray.width * scale, gray.height * scale, opts.kernel ?? 'lanczos3')
      }
      if (opts.pre === 'norm') gray = normalizeGray(gray)
      if (opts.pre === 'bin') gray = legacyBinarize(padGray(gray, 16, 255))
      if (opts.pad) gray = padGray(gray, Number(opts.pad), 255)
      const bytes = encodePgm(gray)
      const params = {
        tessedit_pageseg_mode: String(opts.psm ?? 6),
        preserve_interword_spaces: String(opts.pis ?? 1),
        user_defined_dpi: String(opts.dpi ?? 300)
      }
      await worker.setParameters(params)
      const r = await worker.recognize(bytes, {}, { text: true, blocks: true })
      return { lines: linesFromBlocks(r.data) }
    }
  },

  new: {
    langs: 'Hangul',
    async run(worker, rgba, opts) {
      const result = await recognizeGray(worker, rgbaToGray(rgba), configFrom(opts))
      return { lines: linesFromWords(result.words), words: result.words, text: result.text }
    }
  }
}
