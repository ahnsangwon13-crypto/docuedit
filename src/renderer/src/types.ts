export type DocType =
  | 'application'
  | 'id_card'
  | 'resident_copy'
  | 'bankbook'
  | 'business_reg'
  | 'estimate'
  | 'contract'
  | 'other'

export type Tool = 'select' | 'text' | 'sign'

export interface OcrWord {
  text: string
  x: number
  y: number
  width: number
  height: number
  space?: boolean
  line?: number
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
}

export const TEXT_FONTS: { value: string; label: string }[] = [
  { value: 'Malgun Gothic', label: '맑은 고딕' },
  { value: 'Dotum', label: '돋움' },
  { value: 'Gulim', label: '굴림' },
  { value: 'Batang', label: '바탕' },
  { value: 'Arial', label: 'Arial' },
  { value: 'Times New Roman', label: 'Times New Roman' }
]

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

export type Overlay = TextOverlay | SignatureOverlay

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
}

export interface OpenDocument {
  id: string
  name: string
  pages: PageItem[]
  selectedId: string | null
  selectedOverlayId: string | null
  savedPath?: string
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

