export type DocType =
  | 'application'
  | 'id_card'
  | 'resident_copy'
  | 'bankbook'
  | 'business_reg'
  | 'estimate'
  | 'contract'
  | 'other'

export type Tool = 'select' | 'text' | 'sign' | 'redact' | 'mask' | 'crop' | 'regionOcr'

export interface OcrWord {
  text: string
  x: number
  y: number
  width: number
  height: number
  space?: boolean
  line?: number
  /** OCR text before automatic correction. Absent when unchanged. */
  raw?: string
}

export interface TextOverlay {
  id: string
  type: 'text'
  x: number
  y: number
  width: number
  height: number
  text: string
  fontSize: number
  fontFamily: string
  bold: boolean
  color: string
  fillBg: boolean
  align?: 'left' | 'center' | 'right'
  /** Grow width with typed text. Font size stays fixed. */
  fitWidth?: boolean
}

export const MIN_TEXT_FONT = 8
export const MAX_TEXT_FONT = 200

export interface SignatureOverlay {
  id: string
  type: 'signature'
  x: number
  y: number
  width: number
  height: number
  dataUrl: string
}

export interface ImageOverlay {
  id: string
  type: 'image'
  x: number
  y: number
  width: number
  height: number
  dataUrl: string
}

export interface EraseOverlay {
  id: string
  type: 'erase'
  x: number
  y: number
  width: number
  height: number
  color: string
  /** True for user-placed redaction/mask rectangles (selectable, movable, resizable). */
  mask?: boolean
}

export type Overlay = TextOverlay | SignatureOverlay | ImageOverlay | EraseOverlay

export function isStampOverlay(overlay: Overlay): overlay is SignatureOverlay | ImageOverlay {
  return overlay.type === 'signature' || overlay.type === 'image'
}

export interface PageItem {
  id: string
  sourceName: string
  imageUrl: string
  width: number
  height: number
  docType: DocType
  overlays: Overlay[]
  ocrText?: string
  ocrWords?: OcrWord[]
  ocrSource?: 'pdf' | 'win' | 'tess'
  ocrRevision?: number
  /** User edited recognized words in 수정하기; background OCR must not replace them. */
  ocrUserFixed?: boolean
}

export interface OpenDocument {
  id: string
  name: string
  pages: PageItem[]
  selectedId: string | null
  selectedOverlayId: string | null
  savedPath?: string
  dirty?: boolean
}

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  application: '신청서',
  id_card: '신분증',
  resident_copy: '등본/초본',
  bankbook: '통장사본',
  business_reg: '사업자등록증',
  estimate: '견적서',
  contract: '계약서',
  other: '기타'
}

export const DOC_TYPE_ORDER: DocType[] = [
  'application',
  'id_card',
  'resident_copy',
  'bankbook',
  'business_reg',
  'estimate',
  'contract',
  'other'
]

