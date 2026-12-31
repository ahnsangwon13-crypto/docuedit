import { useCallback } from 'react'
import type { AppLang } from '../types'
import { getLang, useLang } from './prefs'

export const DICT: Record<string, { ko: string; en: string }> = {
  // Common actions & colors
  'common.close': { ko: '닫기', en: 'Close' },
  'common.cancel': { ko: '취소', en: 'Cancel' },
  'common.apply': { ko: '적용', en: 'Apply' },
  'common.save': { ko: '저장', en: 'Save' },
  'common.confirm': { ko: '확인', en: 'Confirm' },
  'common.delete': { ko: '삭제', en: 'Delete' },
  'common.reset': { ko: '초기화', en: 'Reset' },
  'common.processing': { ko: '처리 중…', en: 'Processing…' },
  'page.n': { ko: '{n}페이지', en: 'Page {n}' },
  'color.black': { ko: '검정', en: 'Black' },
  'color.white': { ko: '흰색', en: 'White' },
  'color.gray': { ko: '회색', en: 'Gray' },
  'color.blue': { ko: '파랑', en: 'Blue' },
  'color.red': { ko: '빨강', en: 'Red' },
  'color.green': { ko: '초록', en: 'Green' },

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
  'toolbar.settings': { ko: '설정', en: 'Settings' },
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

  // Settings menu (⚙)
  'settings.title': { ko: '설정', en: 'Settings' },
  'settings.viewMode': { ko: '보기 방식', en: 'View Mode' },
  'settings.theme': { ko: '테마', en: 'Theme' },
  'settings.themeDark': { ko: '다크', en: 'Dark' },
  'settings.themeLight': { ko: '라이트', en: 'Light' },
  'settings.language': { ko: '언어', en: 'Language' },
  'settings.langKo': { ko: '한국어', en: '한국어' },
  'settings.langEn': { ko: 'English', en: 'English' },
  'settings.shortcuts': { ko: '단축키 안내', en: 'Keyboard Shortcuts' },
  'settings.about': { ko: 'DocuEdit 정보', en: 'About DocuEdit' },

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

  // Sidebar, tabs & thumbnail context menu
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
  'pageMenu.ariaLabel': { ko: '페이지 메뉴', en: 'Page actions' },
  'pageMenu.rotateLeft': { ko: '왼쪽 회전', en: 'Rotate Left' },
  'pageMenu.rotateRight': { ko: '오른쪽 회전', en: 'Rotate Right' },
  'pageMenu.duplicate': { ko: '페이지 복제', en: 'Duplicate Page' },
  'pageMenu.exportPdf': { ko: '이 페이지 PDF로 추출', en: 'Export Page as PDF' },
  'pageMenu.delete': { ko: '페이지 삭제', en: 'Delete Page' },

  // DropZone & Recent Files
  'drop.title': { ko: '파일을 여기에 놓으세요', en: 'Drop files here' },
  'drop.subtitle': {
    ko: 'PDF, Word, Excel, PowerPoint, HWP/HWPX, JPG, PNG 지원',
    en: 'Supports PDF, Word, Excel, PowerPoint, HWP/HWPX, JPG, PNG'
  },
  'drop.openBtn': { ko: '서류 열기', en: 'Open files' },
  'recent.title': { ko: '최근 연 파일', en: 'Recent Files' },
  'recent.clear': { ko: '목록 비우기', en: 'Clear' },
  'recent.remove': { ko: '목록에서 제거', en: 'Remove from list' },
  'recent.missing': {
    ko: '파일을 찾을 수 없어 최근 목록에서 제거했습니다.',
    en: 'File not found and was removed from recent files.'
  },
  'recent.openFailed': { ko: '최근 파일을 열지 못했습니다.', en: 'Failed to open recent file.' },

  // SearchBar
  'search.placeholder': { ko: '문서에서 찾기', en: 'Find in document' },
  'search.inputPlaceholder': { ko: '찾기 · 한글, 영어, 숫자', en: 'Find · text, numbers' },
  'search.ariaLabel': { ko: '찾기', en: 'Find' },
  'search.noResults': { ko: '결과 없음', en: 'No results' },
  'search.scanning': { ko: '인식 중', en: 'Scanning' },
  'search.none': { ko: '없음', en: 'None' },
  'search.prev': { ko: '이전', en: 'Previous' },
  'search.prevTitle': { ko: '이전 (Shift+Enter)', en: 'Previous (Shift+Enter)' },
  'search.next': { ko: '다음', en: 'Next' },
  'search.nextTitle': { ko: '다음 (Enter)', en: 'Next (Enter)' },
  'search.edit': { ko: '수정', en: 'Edit' },
  'search.editTitle': {
    ko: '수정 (Ctrl+Enter) · 찾은 글자를 바로 고칩니다. 다 지우면 삭제',
    en: 'Edit (Ctrl+Enter) · Edit matched text inline; clear all to erase'
  },
  'search.replace': { ko: '바꾸기', en: 'Replace' },
  'search.replaceTitle': { ko: '찾은 결과를 한 번에 바꾸기', en: 'Replace all matches at once' },
  'search.closeTitle': { ko: '닫기 (Esc)', en: 'Close (Esc)' },
  'search.replacePlaceholder': {
    ko: '바꿀 내용 (비우면 모두 삭제)',
    en: 'Replace with (leave empty to erase all)'
  },
  'search.replaceLabel': { ko: '바꿀 내용', en: 'Replacement text' },
  'search.replaceAll': { ko: '모두 바꾸기 ({count})', en: 'Replace All ({count})' },

  // TextFormatBar
  'textFmt.toolbar': { ko: '텍스트 서식', en: 'Text formatting' },
  'textFmt.font': { ko: '글꼴', en: 'Font' },
  'textFmt.size': { ko: '글자 크기', en: 'Font size' },
  'textFmt.sizeDec': { ko: '글자 작게', en: 'Decrease font size' },
  'textFmt.sizeInc': { ko: '글자 크게', en: 'Increase font size' },
  'textFmt.bold': { ko: '굵게', en: 'Bold' },
  'textFmt.color': { ko: '글자 색', en: 'Text color' },
  'textFmt.colorTitle': { ko: '글자 색: {color}', en: 'Text color: {color}' },
  'textFmt.colorAria': { ko: '글자 색 {color}', en: 'Text color {color}' },
  'textFmt.customColorAria': { ko: '직접 색상 선택', en: 'Custom color picker' },
  'textFmt.customColorTitle': { ko: '다른 글자 색 선택', en: 'Choose custom text color' },
  'textFmt.fillBg': { ko: '배경', en: 'Fill' },
  'textFmt.fillBgTitle': { ko: '글상자 배경 흰색 채우기', en: 'Fill text box background white' },
  'textFmt.align': { ko: '정렬', en: 'Alignment' },
  'textFmt.alignLeft': { ko: '왼쪽 정렬', en: 'Align Left' },
  'textFmt.alignCenter': { ko: '가운데 정렬', en: 'Align Center' },
  'textFmt.alignRight': { ko: '오른쪽 정렬', en: 'Align Right' },
  'textFmt.deleteBox': { ko: '텍스트 상자 삭제', en: 'Delete text box' },

  // PageOverview
  'overview.ariaLabel': { ko: '전체 페이지', en: 'All pages' },
  'overview.hint': {
    ko: 'Ctrl로 여러 장, Shift로 범위를 고른 뒤 끌어다 놓거나 아래 작업으로 한 번에 처리할 수 있습니다.',
    en: 'Use Ctrl to select multiple pages or Shift for a range, then drag to reorder or apply an action below.'
  },
  'overview.selectedCount': { ko: '{count}장 선택됨', en: '{count} selected' },
  'overview.selectAll': { ko: '전체 선택', en: 'Select All' },
  'overview.deselectAll': { ko: '선택 해제', en: 'Deselect All' },
  'overview.exportSelected': { ko: '선택 PDF 추출', en: 'Export Selected PDF' },
  'overview.deleteSelected': { ko: '선택 삭제', en: 'Delete Selected' },

  // SignatureModal
  'sig.title': { ko: '서명 · 도장 넣기', en: 'Insert Signature / Stamp' },
  'sig.vaultLabel': {
    ko: '저장된 서명 · 도장 (클릭해 바로 붙이기)',
    en: 'Saved Signatures & Stamps (click to place)'
  },
  'sig.deleteFromVault': { ko: '보관함에서 삭제', en: 'Remove from vault' },
  'sig.deleteItemAria': { ko: '{name} 삭제', en: 'Delete {name}' },
  'sig.penSettings': { ko: '펜 설정', en: 'Pen settings' },
  'sig.penWidth': { ko: '펜 굵기', en: 'Pen width' },
  'sig.penColor': { ko: '펜 색상', en: 'Pen color' },
  'sig.penThin': { ko: '가늘게', en: 'Thin' },
  'sig.penMedium': { ko: '보통', en: 'Medium' },
  'sig.penThick': { ko: '굵게', en: 'Thick' },
  'sig.transparentBg': {
    ko: '도장·서명 이미지의 흰 배경 투명하게',
    en: 'Make white background transparent'
  },
  'sig.namePlaceholder': { ko: '이름 (예: 회사직인)', en: 'Name (e.g. Company Seal)' },
  'sig.saveToVault': { ko: '보관함에 저장', en: 'Save to Vault' },
  'sig.openImage': { ko: '이미지 열기', en: 'Open Image' },
  'sig.clear': { ko: '지우기', en: 'Clear' },
  'sig.place': { ko: '페이지에 붙이기', en: 'Place on Page' },
  'sig.defaultName': { ko: '서명 {n}', en: 'Signature {n}' },
  'sig.savedToast': {
    ko: '서명·도장을 보관함에 저장했습니다.',
    en: 'Saved signature/stamp to vault.'
  },
  'sig.vaultFull': {
    ko: '서명 보관함 용량이 가득 찼습니다. 사용하지 않는 서명을 삭제한 뒤 다시 저장해 주세요.',
    en: 'Signature vault is full. Delete unused items and try again.'
  },
  'sig.vaultSaveFailed': {
    ko: '서명 보관함에 저장하지 못했습니다.',
    en: 'Failed to save to signature vault.'
  },

  // ShortcutsDialog
  'shortcuts.title': { ko: '단축키', en: 'Keyboard Shortcuts' },
  'shortcuts.dialogTitle': { ko: '단축키 안내', en: 'Keyboard Shortcuts' },
  'shortcuts.groupTools': { ko: '도구', en: 'Tools' },
  'shortcuts.groupFileEdit': { ko: '파일 · 편집', en: 'File & Edit' },
  'shortcuts.groupViewNav': { ko: '보기 · 탐색', en: 'View & Navigation' },
  'shortcuts.keyTripleClick': { ko: '세 번 클릭', en: 'Triple-click' },
  'shortcuts.keyArrows': { ko: '방향키 / Shift + 방향키', en: 'Arrows / Shift + Arrows' },
  'shortcuts.keyZoom': { ko: 'Ctrl + 휠 / + / - / 0', en: 'Ctrl + Wheel / + / - / 0' },
  'shortcuts.keyPan': { ko: 'Space + 드래그', en: 'Space + Drag' },
  'shortcuts.keyPages': { ko: '휠 / PageUp·PageDown / ←·→', en: 'Wheel / PageUp·PageDown / ←·→' },
  'shortcuts.toolSelect': {
    ko: '선택 · 인식된 글자 클릭/드래그 시 자동 복사',
    en: 'Select · Click or drag recognized text to auto-copy'
  },
  'shortcuts.toolTripleClick': {
    ko: '인식된 한 줄 전체 선택 및 자동 복사',
    en: 'Select and auto-copy an entire recognized line'
  },
  'shortcuts.toolText': { ko: '텍스트 상자 만들기', en: 'Create a text box' },
  'shortcuts.toolEdit': {
    ko: '수정하기 · 인식된 글자 지우고 원래 글꼴로 고치기',
    en: 'Edit Text · Erase recognized text and rewrite in matching font'
  },
  'shortcuts.toolMask': {
    ko: '가리기 · 개인정보 자유 마스킹 및 주민번호 자동 가리기',
    en: 'Mask · Freeform redaction & automatic PII masking'
  },
  'shortcuts.toolCrop': {
    ko: '자르기 · 스캔·사진 여백 자르기',
    en: 'Crop · Trim scan or photo margins'
  },
  'shortcuts.toolImage': { ko: '이미지 넣기', en: 'Insert image' },
  'shortcuts.toolSign': {
    ko: '서명 · 도장 넣기 (보관함·배경 투명화)',
    en: 'Sign / Stamp (vault & background removal)'
  },
  'shortcuts.fileOpen': { ko: '서류 열기', en: 'Open files' },
  'shortcuts.fileSave': { ko: '저장 / 다른 이름으로 저장', en: 'Save / Save As' },
  'shortcuts.filePrint': { ko: '인쇄 미리보기', en: 'Print preview' },
  'shortcuts.editUndo': { ko: '되돌리기', en: 'Undo' },
  'shortcuts.editRedo': { ko: '다시 실행', en: 'Redo' },
  'shortcuts.editCopyPaste': {
    ko: '글상자·서명·이미지 복제 및 스크린샷 붙여넣기',
    en: 'Duplicate text box / signature / image, or paste screenshot'
  },
  'shortcuts.editNudge': {
    ko: '선택한 개체 1px / 10px 미세 이동',
    en: 'Nudge selected object by 1px / 10px'
  },
  'shortcuts.editFind': { ko: '찾기 및 모두 바꾸기', en: 'Find and replace all' },
  'shortcuts.editCopyAll': {
    ko: '현재 페이지 전체 인식 글자 복사',
    en: 'Copy all recognized text on current page'
  },
  'shortcuts.viewZoom': {
    ko: '커서 기준 확대·축소 / 창에 맞춤',
    en: 'Zoom at cursor / fit to window'
  },
  'shortcuts.viewPan': { ko: '화면 끌기 (손바닥 이동)', en: 'Pan canvas (hand drag)' },
  'shortcuts.viewPages': { ko: '이전 / 다음 페이지', en: 'Previous / next page' },
  'shortcuts.viewSidebar': { ko: '페이지 목록 접기 / 펼치기', en: 'Toggle page sidebar' },
  'shortcuts.viewClose': { ko: '프로그램 닫기', en: 'Close application' },
  'shortcuts.viewSwitchTab': { ko: '열린 탭 전환', en: 'Switch open tabs' },
  'shortcuts.viewShortcuts': { ko: '단축키 안내 열기', en: 'Open keyboard shortcuts' },
  'shortcuts.viewEsc': {
    ko: '선택 모드로 돌아가기 / 창 닫기',
    en: 'Return to Select mode / close dialog'
  },

  // PrintPreviewModal
  'print.title': { ko: '인쇄 미리보기', en: 'Print Preview' },
  'print.submit': { ko: '인쇄', en: 'Print' },
  'print.preparing': { ko: '인쇄 준비 중…', en: 'Preparing…' },
  'print.systemDialog': { ko: '시스템 인쇄 창', en: 'System Dialog' },
  'print.noPages': { ko: '인쇄할 페이지가 없습니다.', en: 'No pages to print.' },
  'print.rangeError': {
    ko: '1–{total} 사이의 페이지 번호를 입력하세요 (예: 1-3, 5)',
    en: 'Enter page numbers between 1 and {total} (e.g. 1-3, 5)'
  },
  'print.subtitleEmpty': { ko: '인쇄할 페이지 없음', en: 'No pages selected' },
  'print.subtitlePages': { ko: '총 {pages}장', en: '{pages} pages' },
  'print.subtitleOnePage': { ko: '총 1장', en: '1 page' },
  'print.subtitleCopies': {
    ko: '총 {pages}장 · {copies}부 ({total}매)',
    en: '{pages} pages · {copies} copies ({total} sheets)'
  },
  'print.previewStageAria': { ko: '인쇄 페이지 미리보기', en: 'Print page preview' },
  'print.enterRange': {
    ko: '인쇄할 페이지 범위를 입력하세요.',
    en: 'Enter a page range to print.'
  },
  'print.pagePreviewAlt': { ko: '{n}페이지 미리보기', en: 'Page {n} preview' },
  'print.rendering': { ko: '미리보기 생성 중…', en: 'Rendering preview…' },
  'print.printer': { ko: '프린터', en: 'Printer' },
  'print.defaultPrinter': { ko: '기본 프린터', en: 'Default Printer' },
  'print.range': { ko: '인쇄 범위', en: 'Page Range' },
  'print.rangeAll': { ko: '전체', en: 'All' },
  'print.rangeCurrent': { ko: '현재 페이지', en: 'Current' },
  'print.rangeCustom': { ko: '직접 지정', en: 'Custom' },
  'print.rangePlaceholder': { ko: '예: 1-3, 5', en: 'e.g. 1-3, 5' },
  'print.rangeInputAria': { ko: '인쇄 페이지 범위', en: 'Custom page range' },
  'print.orientation': { ko: '용지 방향', en: 'Orientation' },
  'print.orientAuto': { ko: '자동', en: 'Auto' },
  'print.orientPortrait': { ko: '세로', en: 'Portrait' },
  'print.orientLandscape': { ko: '가로', en: 'Landscape' },
  'print.margins': { ko: '여백', en: 'Margins' },
  'print.marginNone': { ko: '없음', en: 'None' },
  'print.marginNarrow': { ko: '좁게', en: 'Narrow' },
  'print.marginDefault': { ko: '기본', en: 'Default' },
  'print.color': { ko: '색상', en: 'Color' },
  'print.colorColor': { ko: '컬러', en: 'Color' },
  'print.colorMono': { ko: '흑백', en: 'B&W' },
  'print.duplex': { ko: '양면 인쇄', en: 'Two-Sided' },
  'print.duplexSimplex': { ko: '단면', en: 'One-sided' },
  'print.duplexLong': { ko: '긴 쪽 넘김', en: 'Flip on long edge' },
  'print.duplexShort': { ko: '짧은 쪽 넘김', en: 'Flip on short edge' },
  'print.copies': { ko: '매수', en: 'Copies' },
  'print.copiesDec': { ko: '매수 줄이기', en: 'Decrease copies' },
  'print.copiesInc': { ko: '매수 늘리기', en: 'Increase copies' },

  // PII kinds
  'pii.rrn': { ko: '주민등록번호 뒷자리', en: 'Resident ID (last 7 digits)' },
  'pii.phone': { ko: '전화번호', en: 'Phone numbers' },
  'pii.account': { ko: '계좌번호', en: 'Bank accounts' },
  'pii.bizno': { ko: '사업자등록번호', en: 'Business reg. numbers' },
  'pii.email': { ko: '이메일', en: 'Email addresses' },
  'pii.short.rrn': { ko: '주민번호', en: 'ID No.' },
  'pii.short.phone': { ko: '전화', en: 'Phone' },
  'pii.short.account': { ko: '계좌', en: 'Account' },
  'pii.short.bizno': { ko: '사업자', en: 'Biz ID' },
  'pii.short.email': { ko: '이메일', en: 'Email' },

  // Watermark Modal
  'watermark.title': { ko: '워터마크 설정', en: 'Watermark' },
  'watermark.presets': { ko: '빠른 선택', en: 'Presets' },
  'watermark.presetCopy': { ko: '사본', en: 'COPY' },
  'watermark.presetConfidential': { ko: '대외비', en: 'CONFIDENTIAL' },
  'watermark.presetSubmission': { ko: '제출용', en: 'DRAFT' },
  'watermark.presetSecret': { ko: '기밀', en: 'SECRET' },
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
  'scan.previewError': { ko: '미리보기를 만들지 못했습니다.', en: 'Failed to render preview.' },
  'scan.applyError': { ko: '스캔 보정에 실패했습니다.', en: 'Failed to enhance scan.' },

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
  'pdfSave.saveError': { ko: 'PDF 저장에 실패했습니다.', en: 'Failed to save PDF.' },
  'pdfSave.splitError': { ko: 'PDF 분할 저장에 실패했습니다.', en: 'Failed to split and save PDF.' },
  'pdfSave.pageRangeChip': { ko: '{range}쪽', en: 'p.{range}' },

  // UnsavedDialog
  'unsaved.title': { ko: '저장하지 않은 변경 내용', en: 'Unsaved Changes' },
  'unsaved.msgTab': {
    ko: '이 문서에 저장하지 않은 변경 내용이 있습니다. 닫기 전에 저장할까요?',
    en: 'This document has unsaved changes. Save before closing?'
  },
  'unsaved.msgUpdate': {
    ko: '저장하지 않은 문서가 {count}개 있습니다. 업데이트하면 앱이 닫힙니다. 먼저 저장할까요?',
    en: 'You have {count} unsaved document(s). The app will close to update. Save first?'
  },
  'unsaved.msgApp': {
    ko: '저장하지 않은 문서가 {count}개 있습니다. 닫기 전에 저장할까요?',
    en: 'You have {count} unsaved document(s). Save before closing?'
  },
  'unsaved.discard': { ko: '저장 안 함', en: "Don't Save" },

  // UpdateDialog
  'update.title': {
    ko: '새로운 업데이트가 있습니다. 업데이트를 진행하시겠습니까?',
    en: 'A new update is available. Would you like to update now?'
  },
  'update.version': { ko: '버전 {version}', en: 'Version {version}' },
  'update.fastHint': {
    ko: ' · 설치 창 없이 바로 적용됩니다',
    en: ' · Applies automatically without an installer window'
  },
  'update.changes': { ko: '이번 변경', en: "What's New" },
  'update.history': { ko: '업데이트 진행 내역', en: 'Update History' },
  'update.applyingRestart': {
    ko: '업데이트를 적용하고 다시 시작하는 중…',
    en: 'Applying update and restarting…'
  },
  'update.downloadingFast': {
    ko: '업데이트를 받는 중… {percent}%',
    en: 'Downloading update… {percent}%'
  },
  'update.downloadingInstaller': {
    ko: '설치 파일을 받는 중…',
    en: 'Downloading installer…'
  },
  'update.downloadingInstallerPct': {
    ko: '설치 파일을 받는 중… {percent}%{size}',
    en: 'Downloading installer… {percent}%{size}'
  },
  'update.autoApplyLater': {
    ko: '나중에를 눌러도 다음 실행 시 자동으로 적용됩니다.',
    en: 'Even if you choose Later, it will apply automatically on next launch.'
  },
  'update.failed': {
    ko: '업데이트를 받지 못했습니다. 나중에 다시 실행하면 확인할 수 있습니다.',
    en: 'Failed to download the update. You can try again next time you launch.'
  },
  'update.later': { ko: '나중에', en: 'Later' },
  'update.applying': { ko: '적용 중', en: 'Applying…' },
  'update.downloading': { ko: '받는 중', en: 'Downloading…' },
  'update.applyNow': { ko: '지금 적용', en: 'Apply Now' },
  'update.install': { ko: '업데이트', en: 'Update' },

  // AboutDialog
  'about.version': { ko: '버전 {version}', en: 'Version {version}' },
  'about.author': { ko: '제작자', en: 'Author' },
  'about.copyright': { ko: '저작권', en: 'Copyright' },
  'about.privacyNote': {
    ko: '서류는 인터넷 연결 없이 이 PC에서만 처리됩니다.',
    en: 'All documents are processed locally on this PC with no internet connection required.'
  },
  'about.openSource': { ko: '오픈소스 구성요소', en: 'Open Source Components' },

  // PasswordModal
  'password.title': { ko: '비밀번호 필요', en: 'Password Required' },
  'password.hint': {
    ko: '이 파일은 비밀번호로 보호되어 있습니다.',
    en: 'This file is password-protected.'
  },
  'password.placeholder': { ko: '비밀번호', en: 'Password' },
  'password.incorrect': {
    ko: '비밀번호가 올바르지 않습니다. 다시 입력해 주세요.',
    en: 'Incorrect password. Please try again.'
  },
  'passwordSave.title': { ko: '암호 해제 확인', en: 'Remove Password?' },
  'passwordSave.hint': {
    ko: '암호가 걸려 있는 파일입니다. 암호를 해제하여 저장하시겠습니까?',
    en: 'This file is password-protected. Remove the password when saving?'
  },
  'passwordSave.remove': { ko: '암호 해제하여 저장', en: 'Remove & Save' },
  'passwordSave.keep': { ko: '암호 유지', en: 'Keep Password' },

  // PageCanvas mode bars, tooltips & overlay context menu
  'canvas.mode.text.label': { ko: '텍스트', en: 'Text' },
  'canvas.mode.text.desc': { ko: '드래그해서 글상자 만들기', en: 'Drag to create a text box' },
  'canvas.mode.sign.label': { ko: '서명', en: 'Sign' },
  'canvas.mode.sign.desc': { ko: '클릭해서 붙이기', en: 'Click to place' },
  'canvas.mode.redact.label': { ko: '수정하기', en: 'Edit Text' },
  'canvas.mode.redact.desc': {
    ko: '글자를 클릭하거나 드래그 · 다 지우면 삭제 · Esc 취소',
    en: 'Click or drag text · Clear all to erase · Esc to cancel'
  },
  'canvas.mode.mask.label': { ko: '가리기', en: 'Mask' },
  'canvas.mode.mask.desc': { ko: '드래그로 가리기', en: 'Drag to mask area' },
  'canvas.mode.crop.label': { ko: '자르기', en: 'Crop' },
  'canvas.mode.crop.desc': {
    ko: '남길 영역을 드래그한 뒤 적용(Enter)을 누르세요',
    en: 'Drag the area to keep, then press Apply (Enter)'
  },
  'canvas.mode.regionOcr.label': { ko: '영역 인식', en: 'Region OCR' },
  'canvas.mode.regionOcr.desc': {
    ko: '읽을 영역을 드래그하면 다시 읽어 복사하거나 바로 수정할 수 있습니다',
    en: 'Drag an area to re-scan, copy, or edit inline'
  },
  'canvas.mode.symbol.label': { ko: '기호', en: 'Symbol' },
  'canvas.mode.symbol.desc': { ko: '클릭해서 기호 찍기', en: 'Click to stamp a symbol' },
  'canvas.mode.highlight.label': { ko: '형광펜', en: 'Highlight' },
  'canvas.mode.highlight.desc': { ko: '드래그해서 강조하기', en: 'Drag to highlight' },
  'canvas.mode.shape.label': { ko: '도형', en: 'Shape' },
  'canvas.mode.shape.desc': { ko: '드래그해서 그리기', en: 'Drag to draw' },
  'canvas.maskAutoGroup': { ko: '개인정보 자동 가리기', en: 'Auto Mask PII' },
  'canvas.maskCurrentPage': { ko: '현재페이지', en: 'This Page' },
  'canvas.maskCurrentPageTitle': {
    ko: '현재 페이지의 선택한 개인정보를 자동으로 가립니다',
    en: 'Auto-mask selected PII on the current page'
  },
  'canvas.maskAllPages': { ko: '전체페이지', en: 'All Pages' },
  'canvas.maskAllPagesTitle': {
    ko: '전체 페이지의 선택한 개인정보를 자동으로 가립니다',
    en: 'Auto-mask selected PII on all pages'
  },
  'canvas.symbolKind': { ko: '기호 종류', en: 'Symbol type' },
  'canvas.symbolColor': { ko: '기호 색상', en: 'Symbol color' },
  'canvas.highlightColor': { ko: '형광펜 색상', en: 'Highlight color' },
  'canvas.shapeKind': { ko: '도형 종류', en: 'Shape type' },
  'canvas.shapeColor': { ko: '도형 색상', en: 'Shape color' },
  'canvas.strokeWidth': { ko: '선 두께', en: 'Stroke width' },
  'canvas.changeColor': { ko: '색상 변경', en: 'Change color' },
  'canvas.pickColor': { ko: '원하는 색상 선택 ({color})', en: 'Pick custom color ({color})' },
  'canvas.colorSwatch': { ko: '색상 {color}', en: 'Color {color}' },
  'canvas.applyCrop': { ko: '자르기 적용', en: 'Apply Crop' },
  'canvas.exitMode': { ko: '나가기', en: 'Exit' },
  'canvas.exitModeTitle': { ko: '선택으로 돌아가기 (Esc)', en: 'Return to Select mode (Esc)' },
  'canvas.copy': { ko: '복사', en: 'Copy' },
  'canvas.copyOcrAgain': { ko: '인식된 글자 다시 복사', en: 'Copy recognized text again' },
  'canvas.editInline': { ko: '바로 수정', en: 'Edit Inline' },
  'canvas.editInlineTitle': {
    ko: '이 영역의 글자를 지우고 바로 수정합니다',
    en: 'Erase and edit text in this area'
  },
  'canvas.noOcrText': { ko: '인식된 글자가 없습니다.', en: 'No recognized text on this page.' },
  'canvas.stampHint': {
    ko: '붙인 뒤 모서리를 끌어 크기 조절 · Ctrl+C / Ctrl+V로 복제',
    en: 'Drag corners to resize · Ctrl+C / Ctrl+V to duplicate'
  },
  'canvas.ocrScanning': { ko: '글자 인식 중', en: 'Recognizing text…' },
  'canvas.regionOcrScanning': { ko: '선택 영역을 다시 읽는 중…', en: 'Scanning selected area…' },
  'canvas.regionOcrEmpty': {
    ko: '선택 영역에서 글자를 찾지 못했습니다.',
    en: 'No text found in the selected area.'
  },
  'canvas.deleteMask': { ko: '지우기 삭제', en: 'Delete mask' },
  'canvas.deleteHighlight': { ko: '형광펜 삭제', en: 'Delete highlight' },
  'canvas.deleteShape': { ko: '도형 삭제', en: 'Delete shape' },
  'canvas.deleteSymbol': { ko: '기호 삭제', en: 'Delete symbol' },
  'canvas.deleteImage': { ko: '이미지 삭제', en: 'Delete image' },
  'canvas.deleteSignature': { ko: '서명 삭제', en: 'Delete signature' },
  'canvas.altImage': { ko: '삽입 이미지', en: 'Inserted image' },
  'canvas.altSignature': { ko: '서명', en: 'Signature' },
  'canvas.copiedText': { ko: "'{text}' 복사했습니다.", en: "Copied '{text}'." },
  'canvas.copiedTextBox': { ko: '글상자를 복사했습니다.', en: 'Copied text box.' },

  // Overlay context menu
  'overlayMenu.ariaLabel': { ko: '개체 메뉴', en: 'Object actions' },
  'overlayMenu.duplicate': { ko: '복제', en: 'Duplicate' },
  'overlayMenu.bringToFront': { ko: '맨 앞으로 가져오기', en: 'Bring to Front' },
  'overlayMenu.sendToBack': { ko: '맨 뒤로 보내기', en: 'Send to Back' },
  'overlayMenu.delete': { ko: '삭제', en: 'Delete' },

  // History (Undo / Redo descriptive toasts)
  'history.undone': { ko: '실행 취소: {action}', en: 'Undid: {action}' },
  'history.redone': { ko: '다시 실행: {action}', en: 'Redid: {action}' },
  'history.undoneGeneric': { ko: '실행 취소했습니다.', en: 'Undone.' },
  'history.redoneGeneric': { ko: '다시 실행했습니다.', en: 'Redone.' },
  'history.addOverlay': { ko: '개체 추가', en: 'Add object' },
  'history.editOverlay': { ko: '개체 편집', en: 'Edit object' },
  'history.removeOverlay': { ko: '개체 삭제', en: 'Delete object' },
  'history.reorderOverlay': { ko: '개체 순서 변경', en: 'Reorder object' },
  'history.rotatePage': { ko: '페이지 회전', en: 'Rotate page' },
  'history.deletePage': { ko: '페이지 삭제', en: 'Delete page' },
  'history.duplicatePage': { ko: '페이지 복제', en: 'Duplicate page' },
  'history.reorderPages': { ko: '페이지 순서 변경', en: 'Reorder pages' },
  'history.cropPage': { ko: '여백 자르기', en: 'Crop page' },
  'history.scanEnhance': { ko: '스캔 보정', en: 'Scan enhance' },
  'history.watermark': { ko: '워터마크 변경', en: 'Watermark change' },
  'history.pageNumbers': { ko: '페이지 번호 변경', en: 'Page numbers change' },
  'history.maskPii': { ko: '개인정보 가리기', en: 'Mask PII' },
  'history.replaceText': { ko: '글자 바꾸기', en: 'Replace text' },

  // Busy / Cancel loading
  'busy.cancel': { ko: '취소', en: 'Cancel' },
  'busy.cancelling': { ko: '취소하는 중…', en: 'Cancelling…' },
  'busy.cancelled': { ko: '작업을 취소했습니다.', en: 'Cancelled.' },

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
