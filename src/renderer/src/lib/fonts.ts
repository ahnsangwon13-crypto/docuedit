import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { quoteFamily } from './textMetrics'

export interface FontChoice {
  /** Family name used in CSS and canvas. */
  value: string
  label: string
}

const PREFERRED = ['Malgun Gothic', 'Batang', 'Dotum', 'Gulim', 'Gungsuh']

const BUILTIN: FontChoice[] = [
  { value: 'Malgun Gothic', label: '맑은 고딕' },
  { value: 'Batang', label: '바탕' },
  { value: 'Dotum', label: '돋움' },
  { value: 'Gulim', label: '굴림' },
  { value: 'Gungsuh', label: '궁서' }
]

const NOT_TEXT = /emoji|symbol|wingdings|webdings|dingbat|marlett|mdl2|fluent icons|bookshelf|ornament|^ms reference|^ms outlook/i

/** Families matched against the page image. Larger lists only slow each edit down. */
const MATCH_LIMIT = 40

const PROBE_TEXT = '가나다힣한글'
const PROBE_PX = 28
const NONE = '__docuedit_no_font__'

export interface KoreanFonts {
  /** Every Hangul-capable family, for the font menu. */
  all: FontChoice[]
  /** Families that draw Hangul differently from each other, for automatic matching. */
  match: string[]
}

let loaded: KoreanFonts | null = null
let loading: Promise<KoreanFonts> | null = null
const listeners = new Set<(fonts: KoreanFonts) => void>()

function rank(value: string): number {
  const index = PREFERRED.indexOf(value)
  return index < 0 ? PREFERRED.length : index
}

function sortChoices(list: FontChoice[]): FontChoice[] {
  return list.slice().sort((a, b) => rank(a.value) - rank(b.value) || a.label.localeCompare(b.label, 'ko'))
}

let probeCtx: CanvasRenderingContext2D | null = null

function probe(): CanvasRenderingContext2D | null {
  if (probeCtx) return probeCtx
  const canvas = document.createElement('canvas')
  canvas.width = PROBE_PX * PROBE_TEXT.length + 16
  canvas.height = Math.ceil(PROBE_PX * 1.6)
  probeCtx = canvas.getContext('2d', { willReadFrequently: true })
  return probeCtx
}

/** Hash of how the stack draws Hangul. Equal hashes mean the same glyphs were used. */
function signature(stack: string): string {
  const ctx = probe()
  if (!ctx) return ''
  const { width, height } = ctx.canvas
  ctx.clearRect(0, 0, width, height)
  ctx.font = `${PROBE_PX}px ${stack}`
  ctx.fillStyle = '#000'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(PROBE_TEXT, 8, PROBE_PX * 1.15)
  const data = ctx.getImageData(0, 0, width, height).data
  let hash = 0x811c9dc5
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) continue
    hash = Math.imul(hash ^ data[i], 0x01000193) >>> 0
    hash = Math.imul(hash ^ (i & 0xffff), 0x01000193) >>> 0
  }
  return `${hash.toString(16)}:${Math.round(ctx.measureText(PROBE_TEXT).width * 10)}`
}

interface Probed {
  choice: FontChoice
  sig: string
  koreanName: boolean
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

async function detect(): Promise<KoreanFonts> {
  let installed: { en: string; ko: string }[] = []
  try {
    installed = (await window.api?.listFonts?.()) ?? []
  } catch {
    installed = []
  }
  if (installed.length === 0) return { all: BUILTIN, match: BUILTIN.map((font) => font.value) }

  const generics = ['sans-serif', 'serif', 'monospace']
  const base = generics.map((generic) => signature(`${quoteFamily(NONE)}, ${generic}`))
  const distinctFallbacks = new Set(base).size > 1
  const probed: Probed[] = []
  let sinceYield = 0
  for (const font of installed) {
    if (!font.en || font.en.startsWith('@') || NOT_TEXT.test(font.en)) continue
    const names = font.ko && font.ko !== font.en ? [font.en, font.ko] : [font.en]
    for (const name of names) {
      const sigs = generics.map((generic) => signature(`${quoteFamily(name)}, ${generic}`))
      sinceYield += 1
      // A family with its own Hangul draws the same glyphs whatever generic follows it;
      // one without falls through to the generic and looks like the bare fallback.
      const own = distinctFallbacks ? sigs.every((sig) => sig === sigs[0]) : sigs[0] !== base[0]
      const known = PREFERRED.includes(font.en)
      if (!own && !(known && sigs[0] === base[0])) continue
      probed.push({
        choice: { value: name, label: /[가-힣]/.test(font.ko) ? font.ko : font.en },
        sig: sigs[0],
        koreanName: /[가-힣]/.test(font.ko)
      })
      break
    }
    if (sinceYield >= 24) {
      sinceYield = 0
      await nextFrame()
    }
  }

  // Families that only borrow Hangul from a Korean font (same glyphs, no Korean name) are noise.
  const bySig = new Map<string, Probed[]>()
  for (const item of probed) bySig.set(item.sig, [...(bySig.get(item.sig) ?? []), item])
  const kept: Probed[] = []
  for (const group of bySig.values()) {
    const named = group.filter((item) => item.koreanName || PREFERRED.includes(item.choice.value))
    kept.push(...(named.length > 0 && named.length < group.length ? named : group))
  }
  if (!kept.some((item) => item.choice.value === 'Malgun Gothic') && installed.some((font) => font.en === 'Malgun Gothic')) {
    kept.push({ choice: BUILTIN[0], sig: 'malgun', koreanName: true })
  }
  const all = sortChoices(kept.map((item) => item.choice))
  if (all.length === 0) return { all: BUILTIN, match: BUILTIN.map((font) => font.value) }

  const sigOf = new Map(kept.map((item) => [item.choice.value, item.sig]))
  const seenSig = new Set<string>()
  const match: string[] = []
  for (const choice of all) {
    const sig = sigOf.get(choice.value) ?? choice.value
    if (seenSig.has(sig)) continue
    seenSig.add(sig)
    match.push(choice.value)
    if (match.length >= MATCH_LIMIT) break
  }
  return { all, match }
}

/** Installed Hangul-capable fonts. Read once per run, so a newly installed font shows up after a restart. */
export function koreanFonts(): Promise<KoreanFonts> {
  if (loaded) return Promise.resolve(loaded)
  loading ??= detect()
    .catch(() => ({ all: BUILTIN, match: BUILTIN.map((font) => font.value) }))
    .then((fonts) => {
      loaded = fonts
      for (const listener of listeners) listener(fonts)
      return fonts
    })
  return loading
}

export function useKoreanFonts(): FontChoice[] {
  const [fonts, setFonts] = useState<FontChoice[]>(() => loaded?.all ?? BUILTIN)
  // Probing every installed font takes seconds of main-thread time; a PDF still opening comes first.
  const busy = useStore((s) => s.busy)
  useEffect(() => {
    const listener = (next: KoreanFonts): void => setFonts(next.all)
    listeners.add(listener)
    if (loaded) setFonts(loaded.all)
    else if (!busy) void koreanFonts()
    return () => {
      listeners.delete(listener)
    }
  }, [busy])
  return fonts
}

export function fontLabel(value: string): string {
  return (loaded?.all ?? BUILTIN).find((font) => font.value === value)?.label ?? value
}
