import { AlignmentType, Document, ImageRun, Packer, PageBreak, Paragraph, TextRun } from 'docx'
import type { EraseOverlay, OcrWord, PageItem, TextOverlay } from '../types'
import { sameLine } from './ocrSelect'
import { wordHiddenBy } from './piiMask'

const POINTS_PER_PAGE_UNIT = 0.5
const IMAGE_FALLBACK_MAX_EDGE = 1600
const A4_IMAGE_MAX_WIDTH = 600
const A4_IMAGE_MAX_HEIGHT = 860

const KOREAN_FONT = {
  ascii: '맑은 고딕',
  eastAsia: '맑은 고딕',
  hAnsi: '맑은 고딕',
  cs: '맑은 고딕'
} as const

interface ExportToken {
  text: string
  x: number
  y: number
  width: number
  height: number
  line?: number
  space?: boolean
  fontSizePt: number
  bold: boolean
  color?: string
  align?: 'left' | 'center' | 'right'
  source: 'ocr' | 'overlay'
}

function toDocxHexColor(raw?: string): string | undefined {
  if (!raw) return undefined
  const text = raw.trim().toLowerCase()
  if (!text) return undefined
  if (text === 'black') return '000000'
  if (text === 'white') return 'FFFFFF'

  const hex = text.match(/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/)
  if (hex) {
    const digits = hex[1]
    if (digits.length === 3) {
      return (digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2]).toUpperCase()
    }
    return digits.slice(0, 6).toUpperCase()
  }

  const rgb = text.match(/^rgba?\(\s*([+-]?\d*\.?\d+)\s*[,\s]\s*([+-]?\d*\.?\d+)\s*[,\s]\s*([+-]?\d*\.?\d+)/)
  if (rgb) {
    const clamp = (value: number): string =>
      Math.max(0, Math.min(255, Math.round(value)))
        .toString(16)
        .padStart(2, '0')
        .toUpperCase()
    return `${clamp(Number(rgb[1]))}${clamp(Number(rgb[2]))}${clamp(Number(rgb[3]))}`
  }

  return undefined
}

function toPointSize(heightOrFontSize: number): number {
  return Math.max(8, Math.min(36, Math.round(heightOrFontSize * POINTS_PER_PAGE_UNIT)))
}

/**
 * Excludes any OCR word whose center falls inside an `erase` / `mask` overlay,
 * or that has substantial overlap (>= 35% width and >= 40% height) with a mask/erase overlay
 * (e.g. single-token RRN where the trailing 7 digits are masked) so masked PII is never leaked.
 */
export function isWordMaskedByErase(word: OcrWord, erases: EraseOverlay[]): boolean {
  if (erases.length === 0) return false
  if (erases.some((erase) => erase.mask && wordHiddenBy(word, erase))) return true
  const cx = word.x + word.width / 2
  const cy = word.y + word.height / 2
  const wRight = word.x + word.width
  const wBottom = word.y + word.height

  for (const erase of erases) {
    const eRight = erase.x + erase.width
    const eBottom = erase.y + erase.height
    if (cx >= erase.x && cx <= eRight && cy >= erase.y && cy <= eBottom) {
      return true
    }
    const overlapX = Math.max(0, Math.min(wRight, eRight) - Math.max(word.x, erase.x))
    const overlapY = Math.max(0, Math.min(wBottom, eBottom) - Math.max(word.y, erase.y))
    if (
      word.width > 0 &&
      word.height > 0 &&
      overlapX / word.width >= 0.35 &&
      overlapY / word.height >= 0.4
    ) {
      return true
    }
  }
  return false
}

function tokenCenterY(token: ExportToken): number {
  return token.y + token.height / 2
}

function tokensShareLine(a: ExportToken, b: ExportToken): boolean {
  if (a.source === 'ocr' && b.source === 'ocr' && Number.isFinite(a.line) && Number.isFinite(b.line)) {
    return a.line === b.line
  }
  return sameLine(
    { text: a.text, x: a.x, y: a.y, width: a.width, height: a.height },
    { text: b.text, x: b.x, y: b.y, width: b.width, height: b.height }
  )
}

function clusterTokensIntoLines(tokens: ExportToken[]): ExportToken[][] {
  if (tokens.length === 0) return []
  const sorted = tokens
    .slice()
    .sort((a, b) => tokenCenterY(a) - tokenCenterY(b) || a.x - b.x)

  const lines: ExportToken[][] = []
  for (const token of sorted) {
    let matched: ExportToken[] | null = null
    let bestDist = Infinity
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]
      const anchor = line[line.length - 1]
      const avgCy = line.reduce((sum, item) => sum + tokenCenterY(item), 0) / line.length
      const avgH = line.reduce((sum, item) => sum + item.height, 0) / line.length
      const dist = Math.abs(tokenCenterY(token) - avgCy)
      if (dist > Math.max(36, Math.max(avgH, token.height) * 1.5)) break
      const rep: ExportToken = {
        ...anchor,
        y: avgCy - avgH / 2,
        height: avgH
      }
      if (tokensShareLine(rep, token) && dist < bestDist) {
        matched = line
        bestDist = dist
      }
    }
    if (matched) matched.push(token)
    else lines.push([token])
  }

  for (const line of lines) {
    line.sort((a, b) => a.x - b.x)
  }
  lines.sort((a, b) => {
    const ay = a.reduce((sum, item) => sum + tokenCenterY(item), 0) / a.length
    const by = b.reduce((sum, item) => sum + tokenCenterY(item), 0) / b.length
    return ay - by
  })

  return lines
}

function overlayToTokens(overlay: TextOverlay): ExportToken[] {
  const rawLines = overlay.text.replace(/\r\n/g, '\n').split('\n')
  const lineStep = Math.max(overlay.fontSize * 1.35, 10)
  const pt = toPointSize(overlay.fontSize)
  const color = toDocxHexColor(overlay.color)
  const tokens: ExportToken[] = []

  for (let i = 0; i < rawLines.length; i += 1) {
    const lineText = rawLines[i].trim()
    if (!lineText) continue
    tokens.push({
      text: lineText,
      x: overlay.x,
      y: overlay.y + i * lineStep,
      width: overlay.width,
      height: Math.max(8, overlay.fontSize),
      fontSizePt: pt,
      bold: Boolean(overlay.bold),
      color,
      align: overlay.align,
      source: 'overlay'
    })
  }
  return tokens
}

function collectPageTokens(page: PageItem): ExportToken[] {
  const erases = page.overlays.filter((overlay): overlay is EraseOverlay => overlay.type === 'erase')
  const tokens: ExportToken[] = []

  for (const word of page.ocrWords ?? []) {
    if (!word.text || !word.text.trim()) continue
    if (isWordMaskedByErase(word, erases)) continue
    tokens.push({
      text: word.text,
      x: word.x,
      y: word.y,
      width: word.width,
      height: word.height,
      line: word.line,
      space: word.space,
      fontSizePt: toPointSize(word.height),
      bold: false,
      source: 'ocr'
    })
  }

  for (const overlay of page.overlays) {
    if (overlay.type !== 'text' || !overlay.text.trim()) continue
    tokens.push(...overlayToTokens(overlay))
  }

  return tokens
}

function lineToParagraph(line: ExportToken[]): Paragraph {
  const runs: TextRun[] = []
  let bufferedText = ''
  let bufferedStyle: { size: number; bold: boolean; color?: string } | null = null

  const flush = (): void => {
    if (!bufferedText || !bufferedStyle) return
    runs.push(
      new TextRun({
        text: bufferedText,
        font: KOREAN_FONT,
        size: bufferedStyle.size,
        bold: bufferedStyle.bold || undefined,
        color: bufferedStyle.color
      })
    )
    bufferedText = ''
    bufferedStyle = null
  }

  for (let i = 0; i < line.length; i += 1) {
    const token = line[i]
    const needsSpace = i > 0 && !(token.source === 'ocr' && token.space === false)
    const piece = needsSpace ? ` ${token.text}` : token.text
    const size = token.fontSizePt * 2
    const bold = token.bold
    const color = token.color

    if (
      bufferedStyle &&
      bufferedStyle.size === size &&
      bufferedStyle.bold === bold &&
      bufferedStyle.color === color
    ) {
      bufferedText += piece
    } else {
      flush()
      bufferedText = piece
      bufferedStyle = { size, bold, color }
    }
  }
  flush()

  const overlayAlign =
    line.length > 0 && line.every((token) => token.source === 'overlay' && token.align === line[0].align)
      ? line[0].align
      : undefined
  const alignment =
    overlayAlign === 'center'
      ? AlignmentType.CENTER
      : overlayAlign === 'right'
        ? AlignmentType.RIGHT
        : AlignmentType.LEFT

  return new Paragraph({
    alignment,
    spacing: { after: 80 },
    children: runs
  })
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (!result) reject(new Error('페이지 이미지를 변환하지 못했습니다.'))
        else resolve(result)
      },
      'image/jpeg',
      0.9
    )
  })
  return new Uint8Array(await blob.arrayBuffer())
}

async function buildImageFallbackParagraph(page: PageItem): Promise<Paragraph> {
  const { renderPageCanvas } = await import('./export')
  const canvas = await renderPageCanvas(page, IMAGE_FALLBACK_MAX_EDGE)
  const srcW = Math.max(1, canvas.width)
  const srcH = Math.max(1, canvas.height)
  let bytes: Uint8Array
  try {
    bytes = await canvasToJpegBytes(canvas)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }

  const scale = Math.min(A4_IMAGE_MAX_WIDTH / srcW, A4_IMAGE_MAX_HEIGHT / srcH)
  const width = Math.max(1, Math.round(srcW * scale))
  const height = Math.max(1, Math.round(srcH * scale))

  return new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [
      new ImageRun({
        type: 'jpg',
        data: bytes,
        transformation: { width, height }
      })
    ]
  })
}

export async function pagesToDocx(
  pages: PageItem[],
  onProgress?: (msg: string) => void
): Promise<ArrayBuffer> {
  const children: Paragraph[] = []

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]
    onProgress?.(
      pages.length > 1
        ? `Word 문서 만드는 중 (${i + 1}/${pages.length})`
        : 'Word 문서 만드는 중'
    )

    if (i > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }))
    }

    const tokens = collectPageTokens(page)
    if (tokens.length === 0) {
      children.push(await buildImageFallbackParagraph(page))
      continue
    }

    const lines = clusterTokensIntoLines(tokens)
    for (const line of lines) {
      children.push(lineToParagraph(line))
    }
  }

  if (children.length === 0) {
    children.push(new Paragraph({ children: [] }))
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838
            },
            margin: {
              top: 1020,
              right: 1020,
              bottom: 1020,
              left: 1020
            }
          }
        },
        children
      }
    ]
  })

  return Packer.toArrayBuffer(doc)
}
