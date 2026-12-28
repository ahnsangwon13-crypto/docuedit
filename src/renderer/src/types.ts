export type DocType =
  | 'application'
  | 'id_card'
  | 'resident_copy'
  | 'bankbook'
  | 'business_reg'
  | 'estimate'
  | 'contract'
  | 'other'

export type Tool =
  | 'select'
  | 'text'
  | 'sign'
  | 'redact'
  | 'mask'
  | 'crop'
  | 'regionOcr'
  | 'symbol'
  | 'highlight'
  | 'shape'

export type SymbolKind = 'check' | 'circle' | 'cross'
export type ShapeKind = 'highlight' | 'rect' | 'arrow' | 'line'
export type PiiKind = 'rrn' | 'phone' | 'account' | 'bizno' | 'email'
export type ThemeMode = 'dark' | 'light'
export type AppLang = 'ko' | 'en'
export type ViewMode = 'single' | 'continuous'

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
  /** A mask rubbed on with a finger (mobile). Points are 0..1 inside the box; size is the brush width in page units. */
  stroke?: { points: [number, number][]; size: number }
}

export interface ShapeOverlay {
  id: string
  type: 'shape'
  kind: ShapeKind
  x: number
  y: number
  width: number
  height: number
  color: string
  strokeWidth: number
  opacity?: number
  /** Normalized 0..1 endpoints inside bounding box for line/arrow direction. */
  x1?: number
  y1?: number
  x2?: number
  y2?: number
}

export interface SymbolOverlay {
  id: string
  type: 'symbol'
  symbol: SymbolKind
  x: number
  y: number
  width: number
  height: number
  color: string
  strokeWidth?: number
}

export type Overlay =
  | TextOverlay
  | SignatureOverlay
  | ImageOverlay
  | EraseOverlay
  | ShapeOverlay
  | SymbolOverlay

export function isStampOverlay(overlay: Overlay): overlay is SignatureOverlay | ImageOverlay {
  return overlay.type === 'signature' || overlay.type === 'image'
}

export interface WatermarkConfig {
  text: string
  color: string
  opacity: number
  angle: number
  size: 'small' | 'medium' | 'large'
  tiled: boolean
}

export type PageNumberFormat = 'slash' | 'dash' | 'plain' | 'pageOf'
export type PageNumberPosition = 'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-right'

export interface PageNumberConfig {
  format: PageNumberFormat
  position: PageNumberPosition
  start: number
  fontSize: number
  skipFirst: boolean
  color: string
}

export interface PdfOutlineItem {
  title: string
  pageNumber: number
  children?: PdfOutlineItem[]
}

export interface PageItem {
  id: string
  sourceName: string
  imageUrl: string
  width: number
  height: number
  docType: DocType
  overlays: Overlay[]
  watermark?: WatermarkConfig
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
  outline?: PdfOutlineItem[]
  pageNumbers?: PageNumberConfig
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
