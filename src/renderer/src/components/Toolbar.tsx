import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { enterRedact, enterSelect, enterText, openDocuments, pickAndInsertImages } from '../lib/tools'
import { useStore } from '../store'
import appIcon from '../assets/icon-small.svg'
import {
  IconChevronDown,
  IconEdit,
  IconFit,
  IconImage,
  IconMinus,
  IconMore,
  IconOpen,
  IconPlus,
  IconReorder,
  IconRotateLeft,
  IconRotateRight,
  IconSearch,
  IconSelect,
  IconSign,
  IconText,
  IconTrash,
  IconUndo
} from './icons'
import { ToolbarMenu, type MenuEntry } from './ToolbarMenu'
import { Wordmark } from './Wordmark'

interface ToolbarProps {
  onSign: () => void
  onAbout: () => void
  overview: boolean
  onToggleOverview: () => void
}

type CollapsibleGroup = 'view' | 'page' | 'find'

/** Groups move into 더보기 in this order when the row runs out of room. */
const COLLAPSE_ORDER: CollapsibleGroup[] = ['view', 'page', 'find']
const MORE_BUTTON_WIDTH = 30
/** Must match the toolbar CSS: row gap + group padding-left + divider, and in-group gap. */
const GROUP_GAP = 17
const ITEM_GAP = 2

interface TbButtonProps {
  icon: ReactNode
  label?: string
  title: string
  onClick: () => void
  disabled?: boolean
  active?: boolean
  danger?: boolean
  className?: string
  pressed?: boolean
}

function TbButton({ icon, label, title, onClick, disabled, active, danger, className, pressed }: TbButtonProps) {
  const classes = ['tb-btn', label ? 'with-label' : 'icon-only', active ? 'active' : '', danger ? 'danger' : '', className ?? '']
    .filter(Boolean)
    .join(' ')
  return (
    <button
      type="button"
      className={classes}
      title={title}
      aria-label={label ? undefined : title}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
      {label ? <span className="tb-label">{label}</span> : null}
    </button>
  )
}

export function Toolbar({ onSign, onAbout, overview, onToggleOverview }: ToolbarProps) {
  const pages = useStore((s) => s.pages)
  const documents = useStore((s) => s.documents)
  const selectedId = useStore((s) => s.selectedId)
  const tool = useStore((s) => s.tool)
  const zoom = useStore((s) => s.zoom)
  const busy = useStore((s) => s.busy)
  const canUndo = useStore((s) => s.canUndo)
  const selected = pages.find((page) => page.id === selectedId)
  const noPages = busy || pages.length === 0
  const headerRef = useRef<HTMLElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const saveMenuRef = useRef<HTMLButtonElement>(null)
  const [collapsed, setCollapsed] = useState<CollapsibleGroup[]>([])
  const [openMenu, setOpenMenu] = useState<'more' | 'save' | null>(null)

  useLayoutEffect(() => {
    const header = headerRef.current
    const measure = measureRef.current
    if (!header || !measure) return

    const update = (): void => {
      const style = getComputedStyle(header)
      const available = header.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      let needed = measure.getBoundingClientRect().width
      const next: CollapsibleGroup[] = []
      for (const key of COLLAPSE_ORDER) {
        if (needed <= available) break
        const group = measure.querySelector<HTMLElement>(`[data-group="${key}"]`)
        if (!group) continue
        if (next.length === 0) needed += MORE_BUTTON_WIDTH + ITEM_GAP
        needed -= group.getBoundingClientRect().width + (key === 'find' ? ITEM_GAP : GROUP_GAP)
        next.push(key)
      }
      setCollapsed((prev) => (prev.length === next.length && prev.every((key, i) => key === next[i]) ? prev : next))
    }

    const observer = new ResizeObserver(update)
    observer.observe(header)
    observer.observe(measure)
    update()
    void document.fonts?.ready.then(update)
    return () => observer.disconnect()
  }, [])

  const rotate = (direction: 'left' | 'right'): void => {
    if (selected) void useStore.getState().rotatePage(selected.id, direction)
  }
  const deletePage = (): void => {
    if (selected) useStore.getState().deletePage(selected.id)
  }

  function renderGroups(hidden: CollapsibleGroup[]): ReactNode {
    const show = (key: CollapsibleGroup): boolean => !hidden.includes(key)
    return (
      <>
        <div className="toolbar-group brand-group">
          <button
            type="button"
            className="brand"
            title="DocuEdit 정보"
            aria-label="DocuEdit 정보"
            aria-haspopup="dialog"
            onClick={onAbout}
          >
            <img src={appIcon} alt="" width="22" height="22" draggable={false} />
            <Wordmark />
          </button>
          <TbButton icon={<IconOpen />} label="열기" title="열기 (O)" onClick={() => void openDocuments()} disabled={busy} />
        </div>
        <div className="toolbar-group" role="group" aria-label="넣기">
          <TbButton
            icon={<IconText />}
            label="텍스트"
            title="텍스트 (T) · 드래그해서 글상자 만들기"
            active={tool === 'text'}
            pressed={tool === 'text'}
            onClick={enterText}
            disabled={noPages}
          />
          <TbButton
            icon={<IconImage />}
            label="이미지"
            title="이미지 넣기 (I)"
            onClick={() => void pickAndInsertImages()}
            disabled={busy}
          />
          <TbButton
            icon={<IconSign />}
            label="서명"
            title="서명 (G)"
            active={tool === 'sign'}
            pressed={tool === 'sign'}
            onClick={onSign}
            disabled={noPages}
          />
        </div>
        <div className="toolbar-group" role="group" aria-label="고치기">
          <TbButton
            icon={<IconSelect />}
            label="선택"
            title="선택 (V)"
            active={tool === 'select'}
            pressed={tool === 'select'}
            onClick={enterSelect}
            disabled={noPages}
          />
          <TbButton
            icon={<IconEdit />}
            label="수정하기"
            title="수정하기 (E) · 인식된 글자를 지우거나 고칩니다"
            active={tool === 'redact'}
            pressed={tool === 'redact'}
            onClick={enterRedact}
            disabled={noPages}
          />
          <TbButton
            icon={<IconUndo />}
            label="되돌리기"
            title="되돌리기 (Z, Ctrl+Z)"
            onClick={() => useStore.getState().undo()}
            disabled={busy || !canUndo}
          />
          {show('find') ? (
            <span className="tb-subgroup" data-group="find">
              <TbButton
                icon={<IconSearch />}
                label="찾기"
                title="찾기 (F, Ctrl+F)"
                onClick={() => useStore.getState().openSearch()}
                disabled={noPages}
              />
            </span>
          ) : null}
        </div>
        {show('page') ? (
          <div className="toolbar-group" role="group" aria-label="페이지" data-group="page">
            <TbButton icon={<IconRotateLeft />} title="페이지 왼쪽으로 회전" onClick={() => rotate('left')} disabled={busy || !selected} />
            <TbButton icon={<IconRotateRight />} title="페이지 오른쪽으로 회전" onClick={() => rotate('right')} disabled={busy || !selected} />
            <TbButton
              icon={<IconReorder />}
              label="순서바꾸기"
              title="페이지를 모두 보고 순서를 바꿉니다. Ctrl·Shift로 여러 장을 고른 뒤 같이 옮길 수 있습니다."
              active={overview}
              pressed={overview}
              onClick={onToggleOverview}
              disabled={noPages}
            />
            <span className="tb-divider" aria-hidden="true" />
            <TbButton icon={<IconTrash />} title="페이지 삭제" danger onClick={deletePage} disabled={busy || !selected} />
          </div>
        ) : null}
        {show('view') ? (
          <div className="toolbar-group" role="group" aria-label="보기" data-group="view">
            <TbButton
              icon={<IconMinus />}
              title="축소 (Ctrl+-)"
              onClick={() => useStore.getState().zoomOut()}
              disabled={noPages || zoom <= 0.25}
            />
            <button
              type="button"
              className="tb-btn zoom-value"
              title="원래 크기로 (Ctrl+0)"
              onClick={() => useStore.getState().resetZoom()}
              disabled={noPages}
            >
              {Math.round(zoom * 100)}%
            </button>
            <TbButton
              icon={<IconPlus />}
              title="확대 (Ctrl++)"
              onClick={() => useStore.getState().zoomIn()}
              disabled={noPages || zoom >= 4}
            />
            <TbButton icon={<IconFit />} title="창에 맞춤 (Ctrl+0)" onClick={() => useStore.getState().resetZoom()} disabled={noPages} />
          </div>
        ) : null}
      </>
    )
  }

  function renderSave(measure: boolean): ReactNode {
    return (
      <div className="split-btn">
        <button
          type="button"
          className="tb-btn with-label primary split-main"
          title="저장 (Ctrl+S) · 경로가 있으면 그 파일을 덮어씁니다"
          onClick={() => void useStore.getState().saveDocument()}
          disabled={noPages}
          tabIndex={measure ? -1 : undefined}
        >
          <span className="tb-label">저장</span>
        </button>
        <button
          ref={measure ? undefined : saveMenuRef}
          type="button"
          className={`tb-btn primary split-caret${openMenu === 'save' && !measure ? ' open' : ''}`}
          title="다른 저장 방법"
          aria-label="다른 저장 방법"
          aria-haspopup="menu"
          aria-expanded={!measure && openMenu === 'save'}
          onClick={() => setOpenMenu((open) => (open === 'save' ? null : 'save'))}
          disabled={noPages}
          tabIndex={measure ? -1 : undefined}
        >
          <IconChevronDown />
        </button>
      </div>
    )
  }

  const saveItems: MenuEntry[] = [
    {
      key: 'save-as',
      label: '다른 이름으로 저장',
      shortcut: 'Ctrl+Shift+S',
      onSelect: () => void useStore.getState().saveDocumentAs()
    },
    {
      key: 'compress',
      label: '용량 줄여 저장',
      title: '병합 PDF를 최대 20MB로 저장합니다',
      onSelect: () => void useStore.getState().exportPdf()
    },
    { key: 'sep-1', separator: true },
    { key: 'jpg', label: 'JPG로 저장', onSelect: () => void useStore.getState().exportImages({ format: 'jpeg' }) },
    { key: 'png', label: 'PNG로 저장', onSelect: () => void useStore.getState().exportImages({ format: 'png' }) }
  ]
  if (pages.length > 1) {
    saveItems.push(
      { key: 'sep-2', separator: true },
      {
        key: 'jpg-page',
        label: '현재 페이지 JPG로',
        onSelect: () => void useStore.getState().exportImages({ format: 'jpeg', selectedOnly: true })
      },
      {
        key: 'png-page',
        label: '현재 페이지 PNG로',
        onSelect: () => void useStore.getState().exportImages({ format: 'png', selectedOnly: true })
      },
      { key: 'pdf-page', label: '현재 페이지 PDF로', onSelect: () => void useStore.getState().exportPdf({ selectedOnly: true }) }
    )
  }
  if (documents.length > 1) {
    saveItems.push(
      { key: 'sep-3', separator: true },
      { key: 'pdf-all', label: '모든 탭 합쳐 PDF 저장', onSelect: () => void useStore.getState().exportPdfAll() }
    )
  }

  const moreItems: MenuEntry[] = []
  if (collapsed.includes('find')) {
    moreItems.push({
      key: 'find',
      label: '찾기',
      icon: <IconSearch />,
      shortcut: 'F',
      disabled: noPages,
      onSelect: () => useStore.getState().openSearch()
    })
  }
  if (collapsed.includes('page')) {
    if (moreItems.length) moreItems.push({ key: 'sep-page', separator: true })
    moreItems.push(
      { key: 'page-h', heading: '페이지' },
      { key: 'rot-l', label: '왼쪽 회전', icon: <IconRotateLeft />, disabled: busy || !selected, onSelect: () => rotate('left') },
      { key: 'rot-r', label: '오른쪽 회전', icon: <IconRotateRight />, disabled: busy || !selected, onSelect: () => rotate('right') },
      { key: 'reorder', label: overview ? '순서바꾸기 닫기' : '순서바꾸기', icon: <IconReorder />, disabled: noPages, onSelect: onToggleOverview },
      { key: 'del', label: '페이지 삭제', icon: <IconTrash />, danger: true, disabled: busy || !selected, onSelect: deletePage }
    )
  }
  if (collapsed.includes('view')) {
    if (moreItems.length) moreItems.push({ key: 'sep-view', separator: true })
    moreItems.push(
      { key: 'view-h', heading: `보기 · ${Math.round(zoom * 100)}%` },
      { key: 'zoom-out', label: '축소', icon: <IconMinus />, shortcut: 'Ctrl+-', disabled: noPages || zoom <= 0.25, onSelect: () => useStore.getState().zoomOut() },
      { key: 'zoom-in', label: '확대', icon: <IconPlus />, shortcut: 'Ctrl++', disabled: noPages || zoom >= 4, onSelect: () => useStore.getState().zoomIn() },
      { key: 'fit', label: '창에 맞춤', icon: <IconFit />, shortcut: 'Ctrl+0', disabled: noPages, onSelect: () => useStore.getState().resetZoom() }
    )
  }

  return (
    <header ref={headerRef} className="toolbar">
      <div className="toolbar-row">
        {renderGroups(collapsed)}
        <div className="toolbar-end">
          {collapsed.length > 0 ? (
            <button
              ref={moreRef}
              type="button"
              className={`tb-btn icon-only${openMenu === 'more' ? ' open' : ''}`}
              title="더보기"
              aria-label="더보기"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'more'}
              onClick={() => setOpenMenu((open) => (open === 'more' ? null : 'more'))}
            >
              <IconMore />
            </button>
          ) : null}
          {renderSave(false)}
        </div>
      </div>
      <div ref={measureRef} className="toolbar-row toolbar-measure" aria-hidden="true" inert>
        {renderGroups([])}
        <div className="toolbar-end">{renderSave(true)}</div>
      </div>
      {openMenu === 'save' ? (
        <ToolbarMenu anchorRef={saveMenuRef} label="저장 방법" items={saveItems} onClose={() => setOpenMenu(null)} />
      ) : null}
      {openMenu === 'more' && collapsed.length > 0 ? (
        <ToolbarMenu anchorRef={moreRef} label="더보기" items={moreItems} onClose={() => setOpenMenu(null)} />
      ) : null}
    </header>
  )
}
