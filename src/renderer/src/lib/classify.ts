import type { DocType, PageItem } from '../types'
import { DOC_TYPE_ORDER } from '../types'

const RULES: { type: DocType; keywords: string[] }[] = [
  { type: 'id_card', keywords: ['주민등록증', '운전면허', '면허증', '주민등록번호', '운전면허증'] },
  { type: 'bankbook', keywords: ['계좌번호', '예금주', '입출금', '통장', '은행', '예금'] },
  { type: 'application', keywords: ['신청서', '보조금', '지원신청', '신청인', '접수번호'] },
  { type: 'business_reg', keywords: ['사업자등록', '등록번호', '개업연월일', '사업장'] },
  { type: 'resident_copy', keywords: ['주민등록표', '등본', '초본', '세대주', '세대원'] },
  { type: 'estimate', keywords: ['견적서', '견적금액', '공급가액', '견적일자'] },
  { type: 'contract', keywords: ['계약서', '계약일자', '계약금액', '갑', '을'] }
]

export function classifyText(text: string): DocType {
  const haystack = text.replace(/\s+/g, '')
  let best: DocType = 'other'
  let bestScore = 0

  for (const rule of RULES) {
    let score = 0
    for (const keyword of rule.keywords) {
      if (haystack.includes(keyword)) score += keyword.length
    }
    if (score > bestScore) {
      bestScore = score
      best = rule.type
    }
  }

  return best
}

export function sortPagesByTemplate(pages: PageItem[]): PageItem[] {
  const rank = new Map(DOC_TYPE_ORDER.map((type, index) => [type, index]))
  return [...pages].sort((a, b) => {
    const left = rank.get(a.docType) ?? 99
    const right = rank.get(b.docType) ?? 99
    if (left !== right) return left - right
    return 0
  })
}
