import { useCallback } from 'react'
import type { AppLang } from '../types'
import { getLang, useLang } from './prefs'

export const DICT: Record<string, { ko: string; en: string }> = {
  // Common actions
  'common.close': { ko: '닫기', en: 'Close' },
  'common.cancel': { ko: '취소', en: 'Cancel' },
  'common.apply': { ko: '적용', en: 'Apply' },
  'common.save': { ko: '저장', en: 'Save' },
  'common.confirm': { ko: '확인', en: 'Confirm' },
  'common.delete': { ko: '삭제', en: 'Delete' },
  'common.reset': { ko: '초기화', en: 'Reset' },
  'common.processing': { ko: '처리 중…', en: 'Processing…' },

  // Toolbar primary
  'toolbar.open': { ko: '열기', en: 'Open' },
  'toolbar.save': { ko: '저장', en: 'Save' },
  'toolbar.print': { ko: '인쇄', en: 'Print' },
  'toolbar.undo': { ko: '실행 취소', en: 'Undo' },
  'toolbar.redo': { ko: '다시 실행', en: 'Redo' },
  'toolbar.select': { ko: '선택', en: 'Select' },
  'toolbar.text': { ko: '글씨 쓰기', en: 'Text' },
  'toolbar.sign': { ko: '서명 · 도장', en: 'Sign / Stamp' },
  'toolbar.image': { ko: '이미지 넣기', en: 'Image' },
  'toolbar.redact': { ko: '지우기', en: 'Erase' },
  'toolbar.mask': { ko: '가리기', en: 'Mask' },
  'toolbar.highlight': { ko: '형광펜', en: 'Highlight' },
  'toolbar.shape': { ko: '도형', en: 'Shapes' },
  'toolbar.symbol': { ko: '체크 기호', en: 'Symbols' },
  'toolbar.crop': { ko: '자르기', en: 'Crop' },
  'toolbar.regionOcr': { ko: '영역 글자 인식', en: 'Region OCR' },
  'toolbar.rotateLeft': { ko: '왼쪽 회전', en: 'Rotate Left' },
  'toolbar.rotateRight': { ko: '오른쪽 회전', en: 'Rotate Right' },
  'toolbar.search': { ko: '찾기', en: 'Find' },
  'toolbar.overview': { ko: '페이지 모아보기', en: 'Page Overview' },
  'toolbar.more': { ko: '더보기', en: 'More' },
  'toolbar.zoomIn': { ko: '확대', en: 'Zoom In' },
  'toolbar.zoomOut': { ko: '축소', en: 'Zoom Out' },
  'toolbar.fitWidth': { ko: '가로 맞춤', en: 'Fit Width' },
  'toolbar.fitPage': { ko: '한 페이지 맞춤', en: 'Fit Page' },
  'toolbar.textShort': { ko: '텍스트', en: 'Text' },
  'toolbar.imageShort': { ko: '이미지', en: 'Image' },
  'toolbar.signShort': { ko: '서명', en: 'Sign' },
  'toolbar.edit': { ko: '수정하기', en: 'Edit Text' },
  'toolbar.annotate': { ko: '주석', en: 'Annotate' },
  'toolbar.annotateTitle': { ko: '주석 · 기호 스탬프 · 형광펜 · 도형', en: 'Annotate · Symbols · Highlight · Shapes' },
  'toolbar.reorder': { ko: '순서바꾸기', en: 'Reorder' },
  'toolbar.reorderClose': { ko: '순서바꾸기 닫기', en: 'Close Reorder' },
  'toolbar.deletePage': { ko: '페이지 삭제', en: 'Delete Page' },
  'toolbar.saveMethods': { ko: '다른 저장 방법', en: 'Save Options' },

  // Annotate menu
  'annotate.symbol': { ko: '기호 스탬프 (✓ · ○ · ✕)', en: 'Symbol Stamp (✓ · ○ · ✕)' },
  'annotate.highlight': { ko: '형광펜', en: 'Highlight' },
  'annotate.shape': { ko: '도형 (사각형 · 화살표 · 직선)', en: 'Shapes (Rect · Arrow · Line)' },

  // Shapes & Symbols
  'shape.highlight': { ko: '형광펜', en: 'Highlight' },
  'shape.rect': { ko: '사각형', en: 'Rectangle' },
  'shape.arrow': { ko: '화살표', en: 'Arrow' },
  'shape.line': { ko: '직선', en: 'Line' },
  'symbol.check': { ko: '체크 (✓)', en: 'Check (✓)' },
  'symbol.circle': { ko: '동그라미 (○)', en: 'Circle (○)' },
  'symbol.cross': { ko: '가위표 (✕)', en: 'Cross (✕)' },

  // Save menu
  'save.overwrite': { ko: '저장', en: 'Save' },
  'save.saveAs': { ko: '다른 이름으로 저장', en: 'Save As…' },
  'save.compress': { ko: '용량 줄여 저장', en: 'Compress & Save (≤20MB)' },
  'save.pdf': { ko: 'PDF로 저장', en: 'Save as PDF' },
  'save.pdfAdvanced': { ko: 'PDF 최적화 · 암호 · 분할 저장', en: 'Optimize / Encrypt / Split PDF' },
  'save.pdfOptimize': { ko: '용량 선택 · 암호 설정 저장…', en: 'Size Limit & Password…' },
  'save.pdfSplit': { ko: 'PDF 분할 저장…', en: 'Split PDF…' },
  'save.appendPages': { ko: '현재 문서에 페이지 추가', en: 'Append Pages' },
  'save.printPage': { ko: '현재 페이지만 인쇄', en: 'Print Current Page' },
  'save.word': { ko: 'Word(.docx)로 저장', en: 'Save as Word (.docx)' },
  'save.jpg': { ko: 'JPG로 저장', en: 'Save as JPG' },
  'save.png': { ko: 'PNG로 저장', en: 'Save as PNG' },
  'save.jpgPage': { ko: '현재 페이지 JPG로', en: 'Current Page as JPG' },
  'save.pngPage': { ko: '현재 페이지 PNG로', en: 'Current Page as PNG' },
  'save.pdfPage': { ko: '현재 페이지 PDF로', en: 'Current Page as PDF' },
  'save.wordPage': { ko: '현재 페이지 Word(.docx)로', en: 'Current Page as Word (.docx)' },
  'save.pdfAll': { ko: '모든 탭 합쳐 PDF 저장', en: 'Merge All Tabs to PDF' },

  // More menu & 4.0 tools
  'more.toolsHeading': { ko: '추가 도구', en: 'Tools' },
  'more.prefsHeading': { ko: '보기 · 환경설정', en: 'View & Preferences' },
  'more.piiMask': { ko: '개인정보 자동 가리기', en: 'Auto Mask PII' },
  'more.rrnMask': { ko: '주민번호 뒷자리 가리기', en: 'Mask Resident ID' },
  'more.watermark': { ko: '워터마크 넣기', en: 'Watermark…' },
  'more.pageNumbers': { ko: '페이지 번호 넣기', en: 'Page Numbers…' },
  'more.scanEnhance': { ko: '스캔 보정 (그림자 제거 · 원근 펴기)', en: 'Scan Enhance (Clean & Dewarp)…' },
  'more.regionOcr': { ko: '영역 지정 다시 읽기', en: 'Region OCR' },
  'more.regionOcrActive': { ko: '영역 지정 다시 읽기 (사용 중)', en: 'Region OCR (Active)' },
  'more.copyAll': { ko: '현재 페이지 전체 글자 복사', en: 'Copy All Text on Page' },
  'more.crop': { ko: '여백 자르기', en: 'Crop Margins' },
  'more.cropActive': { ko: '여백 자르기 (사용 중)', en: 'Crop Margins (Active)' },
  'more.viewMode': { ko: '보기 방식', en: 'View Mode' },
  'more.viewSingle': { ko: '한 쪽씩 보기', en: 'Single Page' },
  'more.viewContinuous': { ko: '연속 스크롤 보기', en: 'Continuous Scroll' },
  'more.theme': { ko: '테마', en: 'Theme' },
  'more.themeDark': { ko: '다크 테마로 전환', en: 'Switch to Dark Theme' },
  'more.themeLight': { ko: '라이트 테마로 전환', en: 'Switch to Light Theme' },
  'more.language': { ko: '언어: 한국어 / English', en: 'Language: English / 한국어' },
  'more.shortcuts': { ko: '단축키 안내', en: 'Keyboard Shortcuts' },
  'more.about': { ko: 'DocuEdit 정보', en: 'About DocuEdit' },

  // Mode pills
  'mode.edit': { ko: '편집하기', en: 'Edit' },
  'mode.view': { ko: '보기', en: 'View' },
  'mode.ocrFix': { ko: '글자 수정하기', en: 'Fix OCR Text' },

  // Sidebar & tabs
  'sidebar.pages': { ko: '페이지', en: 'Pages' },
  'sidebar.outline': { ko: '목차', en: 'Outline' },
  'sidebar.noOutline': { ko: '이 문서에는 목차가 없습니다.', en: 'No outline in this document.' },
  'sidebar.addPages': { ko: '페이지 추가', en: 'Add Pages' },
  'sidebar.addPagesTitle': { ko: '현재 문서 뒤에 PDF나 이미지 페이지 추가', en: 'Append PDF or image pages to this document' },
  'sidebar.collapse': { ko: '페이지 목록 접기 (Ctrl+B)', en: 'Collapse Sidebar (Ctrl+B)' },
  'sidebar.expand': { ko: '페이지 목록 펼치기 (Ctrl+B)', en: 'Expand Sidebar (Ctrl+B)' },
  'sidebar.viewSingle': { ko: '단일 페이지 보기', en: 'Single Page View' },
  'sidebar.viewContinuous': { ko: '연속 스크롤 보기', en: 'Continuous Scroll View' },
  'sidebar.pageCount': { ko: '{count}쪽', en: '{count} pages' },
  'tabs.newDoc': { ko: '파일 열기', en: 'Open File' },
  'tabs.closeTab': { ko: '탭 닫기', en: 'Close Tab' },

  // DropZone
  'drop.title': { ko: '파일을 여기에 놓으세요', en: 'Drop files here' },
  'drop.subtitle': {
    ko: 'PDF, Word, Excel, PowerPoint, HWP/HWPX, JPG, PNG 지원',
    en: 'Supports PDF, Word, Excel, PowerPoint, HWP/HWPX, JPG, PNG'
  },
  'drop.openBtn': { ko: '서류 열기', en: 'Open files' },

  // Search & Shortcuts
  'search.placeholder': { ko: '문서에서 찾기', en: 'Find in document' },
  'search.noResults': { ko: '결과 없음', en: 'No results' },
  'shortcuts.title': { ko: '단축키', en: 'Keyboard Shortcuts' },

  // Print preview
  'print.title': { ko: '인쇄 미리보기', en: 'Print Preview' },
  'print.submit': { ko: '인쇄', en: 'Print' },

  // PII kinds
  'pii.rrn': { ko: '주민등록번호 뒷자리', en: 'Resident ID (last 7 digits)' },
  'pii.phone': { ko: '전화번호', en: 'Phone numbers' },
  'pii.account': { ko: '계좌번호', en: 'Bank accounts' },
  'pii.bizno': { ko: '사업자등록번호', en: 'Business reg. numbers' },
  'pii.email': { ko: '이메일', en: 'Email addresses' },

  // Watermark Modal
  'watermark.title': { ko: '워터마크 설정', en: 'Watermark' },
  'watermark.presets': { ko: '빠른 선택', en: 'Presets' },
  'watermark.text': { ko: '워터마크 문구', en: 'Watermark Text' },
  'watermark.textPlaceholder': { ko: '예: 사본, 대외비, 제출용', en: 'e.g. COPY, CONFIDENTIAL' },
  'watermark.color': { ko: '색상', en: 'Color' },
  'watermark.opacity': { ko: '투명도', en: 'Opacity' },
  'watermark.angle': { ko: '기울기', en: 'Angle' },
  'watermark.angleDiag': { ko: '대각선 (-45°)', en: 'Diagonal (-45°)' },
  'watermark.angleHoriz': { ko: '가로 (0°)', en: 'Horizontal (0°)' },
  'watermark.size': { ko: '크기', en: 'Size' },
  'watermark.sizeSmall': { ko: '작게', en: 'Small' },
  'watermark.sizeMedium': { ko: '보통', en: 'Medium' },
  'watermark.sizeLarge': { ko: '크게', en: 'Large' },
  'watermark.pattern': { ko: '배치', en: 'Layout' },
  'watermark.patternCenter': { ko: '가운데', en: 'Center' },
  'watermark.patternTiled': { ko: '반복 타일', en: 'Tiled' },
  'watermark.scope': { ko: '적용 범위', en: 'Apply To' },
  'watermark.scopeCurrent': { ko: '현재 페이지', en: 'Current Page' },
  'watermark.scopeAll': { ko: '전체 페이지', en: 'All Pages' },
  'watermark.remove': { ko: '워터마크 제거', en: 'Remove Watermark' },

  // Page Number Modal
  'pageNum.title': { ko: '페이지 번호', en: 'Page Numbers' },
  'pageNum.format': { ko: '표시 형식', en: 'Format' },
  'pageNum.position': { ko: '위치', en: 'Position' },
  'pageNum.posBottomCenter': { ko: '하단 가운데', en: 'Bottom Center' },
  'pageNum.posBottomRight': { ko: '하단 오른쪽', en: 'Bottom Right' },
  'pageNum.posBottomLeft': { ko: '하단 왼쪽', en: 'Bottom Left' },
  'pageNum.posTopRight': { ko: '상단 오른쪽', en: 'Top Right' },
  'pageNum.start': { ko: '시작 번호', en: 'Start Number' },
  'pageNum.fontSize': { ko: '글자 크기', en: 'Font Size' },
  'pageNum.skipFirst': { ko: '1페이지(표지) 제외', en: 'Skip first page (cover)' },
  'pageNum.preview': { ko: '미리보기', en: 'Preview' },
  'pageNum.remove': { ko: '번호 제거', en: 'Remove Numbers' },

  // Scan Enhance Modal
  'scan.title': { ko: '스캔 보정', en: 'Scan Enhance' },
  'scan.filter': { ko: '보정 모드', en: 'Enhancement' },
  'scan.filterNone': { ko: '원본', en: 'Original' },
  'scan.filterDocument': { ko: '문서 깔끔하게', en: 'Clean Document' },
  'scan.filterBw': { ko: '선명한 흑백', en: 'Crisp B&W' },
  'scan.brightness': { ko: '밝기', en: 'Brightness' },
  'scan.contrast': { ko: '대비', en: 'Contrast' },
  'scan.perspective': { ko: '4모서리 원근 펴기', en: '4-Corner Perspective' },
  'scan.perspectiveHint': {
    ko: '문서의 네 모서리를 드래그해 맞춰 주세요.',
    en: 'Drag the 4 handles to the document corners.'
  },
  'scan.resetCorners': { ko: '모서리 초기화', en: 'Reset Corners' },
  'scan.previewResult': { ko: '보정 결과 미리보기', en: 'Preview Result' },
  'scan.editCorners': { ko: '모서리 다시 조정', en: 'Adjust Corners' },
  'scan.rendering': { ko: '미리보기 생성 중…', en: 'Rendering preview…' },
  'scan.applying': { ko: '고해상도 적용 중…', en: 'Applying full resolution…' },

  // PDF Save Modal
  'pdfSave.title': { ko: 'PDF 저장 · 분할', en: 'Save / Split PDF' },
  'pdfSave.tabOptimize': { ko: '최적화 · 암호 저장', en: 'Optimize & Encrypt' },
  'pdfSave.tabSplit': { ko: 'PDF 분할 저장', en: 'Split PDF' },
  'pdfSave.targetSize': { ko: '목표 파일 용량', en: 'Target File Size' },
  'pdfSave.sizeOriginal': { ko: '원본 유지', en: 'Original' },
  'pdfSave.password': { ko: '비밀번호 설정', en: 'Password Protection' },
  'pdfSave.passwordPlaceholder': {
    ko: '비밀번호 설정 (비우면 암호 없음 / 암호 해제 저장)',
    en: 'Password (leave blank for no password / unlock)'
  },
  'pdfSave.passwordConfirm': { ko: '비밀번호 확인', en: 'Confirm Password' },
  'pdfSave.passwordConfirmPlaceholder': { ko: '비밀번호를 한 번 더 입력하세요', en: 'Re-enter password' },
  'pdfSave.passwordMismatch': { ko: '비밀번호가 일치하지 않습니다.', en: 'Passwords do not match.' },
  'pdfSave.splitMode': { ko: '분할 방식', en: 'Split Mode' },
  'pdfSave.splitEach': { ko: '1쪽씩 모두 분할', en: 'Every 1 page' },
  'pdfSave.splitEveryN': { ko: 'N쪽씩 분할', en: 'Every N pages' },
  'pdfSave.splitCustom': { ko: '직접 범위 지정', en: 'Custom ranges' },
  'pdfSave.stepLabel': { ko: '분할 단위 (쪽)', en: 'Pages per file' },
  'pdfSave.rangePlaceholder': { ko: '예: 1-3, 4-6, 7', en: 'e.g. 1-3, 4-6, 7' },
  'pdfSave.rangeError': {
    ko: '1–{total} 사이의 페이지 범위를 쉼표로 구분해 입력하세요 (예: 1-3, 4-6)',
    en: 'Enter comma-separated ranges within 1–{total} (e.g. 1-3, 4-6)'
  },
  'pdfSave.splitSummary': {
    ko: '총 {count}개의 PDF 파일이 생성됩니다.',
    en: '{count} PDF files will be created.'
  },
  'pdfSave.saveToFolder': { ko: '폴더 선택 후 저장', en: 'Choose Folder & Save' },

  // Status & toast
  'toast.saved': { ko: '저장했습니다.', en: 'Saved.' },
  'toast.copied': { ko: '복사했습니다.', en: 'Copied.' },
  'toast.masked': { ko: '{count}곳을 가렸습니다.', en: 'Masked {count} items.' },
  'toast.noPii': { ko: '가릴 개인정보를 찾지 못했습니다.', en: 'No matching PII found.' }
}

export function t(
  key: string,
  vars?: Record<string, string | number>,
  langOverride?: AppLang
): string {
  const entry = DICT[key]
  const lang = langOverride ?? getLang()
  let text = entry ? entry[lang] ?? entry.ko : key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
    }
  }
  return text
}

export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  const lang = useLang()
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => t(key, vars, lang),
    [lang]
  )
}
