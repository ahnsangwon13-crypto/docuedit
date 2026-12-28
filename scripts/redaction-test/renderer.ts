// Runs the app's real save/export code in Chromium and hands the resulting files back to run.mjs.
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib'
import type { OcrWord, Overlay, PageItem } from '../../src/renderer/src/types'
import { pagesToPdf, splitPagesToPdfs } from '../../src/renderer/src/lib/export'
import { registerPdfPage, type PdfSource } from '../../src/renderer/src/lib/pdfSource'
import { pagesToDocx } from '../../src/renderer/src/lib/wordExport'
import * as pii from '../../src/renderer/src/lib/piiMask'
import { findHits } from '../../src/renderer/src/lib/search'

const W = 595
const H = 842
export const RRN = '950718-1110117'

/** Page 1 is public and links to page 2; both share one Resources dictionary and one form field parent. */
async function makeSource(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const p1 = doc.addPage([W, H])
  const p2 = doc.addPage([W, H])
  p1.drawText('PUBLIC-PAGE-ONE', { x: 60, y: 700, size: 18, font })
  p2.drawText(RRN, { x: 60, y: 700, size: 18, font })
  p2.drawText('PUBLIC-PAGE-TWO', { x: 60, y: 500, size: 18, font })
  const ctx = doc.context

  const form = ctx.register(
    ctx.stream('BT /F1 12 Tf 10 10 Td (SECRET-IN-FORM) Tj ET', {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, 200, 40],
      Resources: { Font: { F1: font.ref } }
    })
  )
  p2.pushOperators()
  p2.node.addContentStream(ctx.register(ctx.stream('q 1 0 0 1 60 600 cm /FmSecret Do Q')))
  const r1 = p1.node.normalizedEntries().Resources
  const r2 = p2.node.normalizedEntries().Resources
  const shared = ctx.obj({ Font: ctx.obj({}), XObject: ctx.obj({ FmSecret: form }) })
  for (const res of [r1, r2]) {
    const fonts = res.lookup(PDFName.of('Font')) as unknown as { entries: () => [PDFName, never][] }
    for (const [k, v] of fonts.entries()) (shared.get(PDFName.of('Font')) as never as { set: (a: PDFName, b: never) => void }).set(k, v)
  }
  const sharedRef = ctx.register(shared)
  p1.node.set(PDFName.of('Resources'), sharedRef)
  p2.node.set(PDFName.of('Resources'), sharedRef)

  const parentRef = ctx.nextRef()
  const w1 = ctx.register(
    ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [300, 690, 400, 710], Parent: parentRef, P: p1.ref, T: PDFString.of('a'), V: PDFString.of('PUBLIC-FIELD') })
  )
  const w2 = ctx.register(
    ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [300, 690, 400, 710], Parent: parentRef, P: p2.ref, T: PDFString.of('b'), V: PDFString.of('SECRET-IN-FIELD') })
  )
  ctx.assign(parentRef, ctx.obj({ T: PDFString.of('grp'), Kids: [w1, w2] }))
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 650, 200, 670], Dest: [p2.ref, 'Fit'] }))
  p1.node.set(PDFName.of('Annots'), ctx.obj([link, w1]))
  p2.node.set(PDFName.of('Annots'), ctx.obj([w2]))
  return doc.save()
}

function pageImage(lines: [string, number, number][]): string {
  const c = document.createElement('canvas')
  c.width = W * 2
  c.height = H * 2
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#000'
  g.font = '36px Arial'
  for (const [t, x, y] of lines) g.fillText(t, x, y)
  return c.toDataURL('image/png')
}

let seq = 0
function makePage(source: PdfSource, pageNumber: number, overlays: Overlay[], words: OcrWord[] = [], rotation = 0): PageItem {
  const lines: [string, number, number][] = pageNumber === 1 ? [['PUBLIC-PAGE-ONE', 120, 284]] : [[RRN, 120, 284], ['PUBLIC-PAGE-TWO', 120, 684]]
  const imageUrl = `${pageImage(lines)}#${(seq += 1)}`
  registerPdfPage(imageUrl, { source, pageNumber, rotation, scan: false })
  const flip = rotation % 180 !== 0
  return {
    id: `p${seq}`,
    sourceName: 'sample.pdf',
    imageUrl,
    width: (flip ? H : W) * 2,
    height: (flip ? W : H) * 2,
    docType: 'other',
    overlays,
    ocrWords: words
  }
}

const erase = (mask: boolean): Overlay => ({ id: `e${(seq += 1)}`, type: 'erase', x: 110, y: 245, width: 300, height: 50, color: '#111111', ...(mask ? { mask: true } : {}) })
const sign = (): Overlay => ({ id: `s${(seq += 1)}`, type: 'shape', kind: 'rect', x: 500, y: 900, width: 100, height: 60, color: '#ff0000', strokeWidth: 3 })
const word = (text: string, x: number, width: number, y = 250): OcrWord => ({ text, x, y, width, height: 36 })

async function runAll(): Promise<{ files: Record<string, ArrayBuffer>; checks: Record<string, boolean> }> {
  const data = await makeSource()
  const source: PdfSource = { data, ready: Promise.resolve() }
  const src = (n: number, o: Overlay[] = [], rot = 0): PageItem => makePage(source, n, o, [], rot)
  const files: Record<string, ArrayBuffer> = {}
  const save = async (name: string, pages: PageItem[], opts?: Parameters<typeof pagesToPdf>[2]): Promise<void> => {
    files[name] = (await pagesToPdf(pages, undefined, opts)).data
  }
  files['control-source'] = data.slice().buffer as ArrayBuffer
  await save('control-untouched', [src(1), src(2)])
  await save('control-signed', [src(1, [sign()])])
  await save('masked-page', [src(2, [erase(true)])])
  await save('masked-with-public', [src(1), src(2, [erase(true)])])
  await save('masked-with-signed-public', [src(1, [sign()]), src(2, [erase(true)])])
  await save('edited-text', [src(1), src(2, [erase(false)])])
  await save('extracted-page-one', [src(1)])
  await save('masked-rotated', [src(2, [{ ...erase(true), x: 0, y: 0, width: H * 2, height: W * 2 } as Overlay], 90)])
  await save('masked-small', [src(1), src(2, [erase(true)])], { maxBytes: 40 * 1024 })
  await save('masked-password', [src(1), src(2, [erase(true)])], { password: '비밀번호Aa1!' })
  const parts = await splitPagesToPdfs([src(1), src(2, [erase(true)])], [[0], [1]], 'x')
  parts.forEach((part, i) => (files[`masked-split-${i + 1}`] = part.data))

  // Recognized words: masked values must not survive in copy, search or Word files.
  const checks: Record<string, boolean> = {}
  const visible = (pii as unknown as { visibleWords?: (p: PageItem) => OcrWord[] }).visibleWords ?? ((p: PageItem) => p.ocrWords ?? [])
  const label = `주민등록번호:${RRN}`
  for (const [name, token] of [['bare', RRN], ['labelled', label], ['trailing', `${RRN}(홍길동)`]] as const) {
    const words = [word(token, 120, 420), word('홍길동', 700, 100)]
    const masks = pii.makePiiMaskOverlays(words, ['rrn'], W * 2, H * 2)
    checks[`${name}: found`] = masks.length === 1
    const stripped = pii.wordsInsideRects(words, masks)
    checks[`${name}: stripped from words`] = stripped.length === 1 && stripped[0].text === token
    // Same page when recognition finishes after the mask was placed, or the mask was moved there.
    const late = { ...src(2, masks), ocrWords: words }
    const text = visible(late).map((w) => w.text).join(' ')
    checks[`${name}: late OCR not copyable`] = !text.includes('1110117') && text.includes('홍길동')
    checks[`${name}: not searchable`] = findHits([late], '1110117').length === 0
    files[`docx-${name}`] = await pagesToDocx([late])
  }
  // The drawn box has to reach the real glyph positions when Hangul and digits share a word.
  const g = document.createElement('canvas').getContext('2d')!
  g.font = '36px "Malgun Gothic"'
  for (const [name, token] of [['labelled', label], ['trailing', `${RRN}(홍길동)`]] as const) {
    const [m] = pii.makePiiMaskOverlays([word(token, 120, g.measureText(token).width)], ['rrn'], W * 2, H * 2)
    const from = 120 + g.measureText(token.slice(0, token.indexOf('1110117'))).width
    const to = from + g.measureText('1110117').width
    checks[`${name}: box covers all seven digits`] = Boolean(m) && m.x <= from + 1 && m.x + m.width >= to - 1
  }
  return { files, checks }
}

;(window as unknown as { runAll: typeof runAll }).runAll = runAll
