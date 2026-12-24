import { useEffect, useRef } from 'react'
import { IconClose } from './icons'

interface ShortcutsDialogProps {
  onClose: () => void
}

const GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: '도구',
    items: [
      ['V', '선택 · 인식된 글자 클릭/드래그 시 자동 복사'],
      ['세 번 클릭', '인식된 한 줄 전체 선택 및 자동 복사'],
      ['T', '텍스트 상자 만들기'],
      ['E', '수정하기 · 인식된 글자 지우고 원래 글꼴로 고치기'],
      ['M', '가리기 · 개인정보 자유 마스킹 및 주민번호 자동 가리기'],
      ['C', '자르기 · 스캔·사진 여백 자르기'],
      ['I', '이미지 넣기'],
      ['G', '서명 · 도장 넣기 (보관함·배경 투명화)']
    ]
  },
  {
    title: '파일 · 편집',
    items: [
      ['O', '서류 열기'],
      ['Ctrl + S / Ctrl + Shift + S', '저장 / 다른 이름으로 저장'],
      ['Ctrl + P', '인쇄 미리보기'],
      ['Ctrl + Z / Z', '되돌리기'],
      ['Ctrl + Y / Ctrl + Shift + Z', '다시 실행'],
      ['Ctrl + C / Ctrl + V', '글상자·서명·이미지 복제 및 스크린샷 붙여넣기'],
      ['방향키 / Shift + 방향키', '선택한 개체 1px / 10px 미세 이동'],
      ['Ctrl + F', '찾기 및 모두 바꾸기'],
      ['Ctrl + Shift + C', '현재 페이지 전체 인식 글자 복사']
    ]
  },
  {
    title: '보기 · 탐색',
    items: [
      ['Ctrl + 휠 / + / - / 0', '커서 기준 확대·축소 / 창에 맞춤'],
      ['Space + 드래그', '화면 끌기 (손바닥 이동)'],
      ['휠 / PageUp·PageDown / ←·→', '이전 / 다음 페이지'],
      ['Ctrl + B', '페이지 목록 접기 / 펼치기'],
      ['Ctrl + W', '프로그램 닫기'],
      ['Ctrl + Tab', '열린 탭 전환'],
      ['F1 / ?', '단축키 안내 열기'],
      ['Esc', '선택 모드로 돌아가기 / 창 닫기']
    ]
  }
]

export function ShortcutsDialog({ onClose }: ShortcutsDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent): void {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="shortcuts-title">단축키 안내</h2>
          <button
            type="button"
            className="modal-close"
            title="닫기"
            aria-label="닫기"
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </div>
        <div className="shortcuts-groups">
          {GROUPS.map((group) => (
            <div key={group.title} className="shortcuts-group">
              <h3>{group.title}</h3>
              <dl>
                {group.items.map(([key, desc]) => (
                  <div key={key} className="shortcut-row">
                    <dt>
                      <kbd>{key}</kbd>
                    </dt>
                    <dd>{desc}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button ref={closeRef} type="button" className="primary" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  )
}
