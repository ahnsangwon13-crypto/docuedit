import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '../lib/i18n'
import { setLang, setTheme, setViewMode, useLang, useTheme, useViewMode } from '../lib/prefs'
import {
  appendDocuments,
  enterCrop,
  enterHighlight,
  enterMask,
  enterRedact,
  enterRegionOcr,
  enterSelect,
  enterShape,
  enterSymbol,
  enterText,
  openDocuments,
  pickAndInsertImages
} from '../lib/tools'
import { useStore } from '../store'
import appIcon from '../assets/icon-small.svg'
import {
  IconCheckCircle,
  IconChevronDown,
  IconCopyText,
  IconCrop,
  IconEdit,
  IconFit,
  IconGlobe,
  IconHash,
  IconHelp,
  IconHighlighter,
  IconImage,
  IconLock,
  IconMask,
  IconMinus,
  IconMoon,
  IconMore,
  IconOpen,
  IconPlus,
  IconPrint,
  IconRedo,
  IconRegionOcr,
  IconReorder,
  IconRotateLeft,
  IconRotateRight,
  IconScan,
  IconScroll,
  IconSearch,
  IconSelect,
  IconSettings,
  IconShapes,
  IconSign,
  IconSplit,
  IconSun,
  IconText,
  IconTrash,
  IconUndo,
  IconWatermark
} from './icons'
import { ToolbarMenu, type MenuEntry } from './ToolbarMenu'
import { Wordmark } from './Wordmark'

interface ToolbarProps {
  onSign: () => void
  onAbout: () => void
  onShortcuts: () => void
  onPrint: (selectedOnly?: boolean) => void
  onWatermark: () => void
  onPageNumbers: () => void
  onScanEnhance: () => void
  onPdfSaveOptions: () => void
  onPdfSplit: () => void
  overview: boolean
  onToggleOverview: () => void
}

type CollapsibleGroup = 'view' | 'page' | 'find' | 'print' | 'insert' | 'edit'

/** Groups move into 더보기 in this order when the row runs out of room. */
const COLLAPSE_ORDER: CollapsibleGroup[] = ['view', 'page', 'find', 'print', 'insert', 'edit']
/** Must match the toolbar CSS: row gap (6) + group padding-left (6) + divider (1), and in-group gap (2). */
const GROUP_GAP = 13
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

export function Toolbar({
  onSign,
  onAbout,
  onShortcuts,
  onPrint,
  onWatermark,
  onPageNumbers,
  onScanEnhance,
  onPdfSaveOptions,
  onPdfSplit,
  overview,
  onToggleOverview
}: ToolbarProps) {
  const t = useT()
  const theme = useTheme()
  const lang = useLang()
  const viewMode = useViewMode()
  const pages = useStore((s) => s.pages)
  const documents = useStore((s) => s.documents)
  const selectedId = useStore((s) => s.selectedId)
  const tool = useStore((s) => s.tool)
  const zoom = useStore((s) => s.zoom)
  const busy = useStore((s) => s.busy)
  const canUndo = useStore((s) => s.canUndo)
  const canRedo = useStore((s) => s.canRedo)
  const selected = pages.find((page) => page.id === selectedId)
  const noPages = busy || pages.length === 0
  const headerRef = useRef<HTMLElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const settingsRef = useRef<HTMLButtonElement>(null)
  const saveMenuRef = useRef<HTMLButtonElement>(null)
  const annotateRef = useRef<HTMLButtonElement>(null)
  const [collapsed, setCollapsed] = useState<CollapsibleGroup[]>([])
  const [openMenu, setOpenMenu] = useState<'more' | 'settings' | 'save' | 'annotate' | null>(null)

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
        needed -= group.getBoundingClientRect().width + (key === 'find' || key === 'print' ? ITEM_GAP : GROUP_GAP)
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
  }, [lang])

  const rotate = (direction: 'left' | 'right'): void => {
    if (selected) void useStore.getState().rotatePage(selected.id, direction)
  }
  const deletePage = (): void => {
    if (selected) useStore.getState().deletePage(selected.id)
  }

  const annotateActive = tool === 'symbol' || tool === 'highlight' || tool === 'shape'

  function renderGroups(hidden: CollapsibleGroup[], measure: boolean): ReactNode {
    const show = (key: CollapsibleGroup): boolean => !hidden.includes(key)
    return (
      <>
        <div className="toolbar-group brand-group">
          <button
            type="button"
            className="brand"
            title={t('more.about')}
            aria-label={t('more.about')}
            aria-haspopup="dialog"
            onClick={onAbout}
            tabIndex={measure ? -1 : undefined}
          >
            <img src={appIcon} alt="" width="22" height="22" draggable={false} />
            <Wordmark />
          </button>
          <TbButton
            icon={<IconOpen />}
            label={t('toolbar.open')}
            title={`${t('toolbar.open')} (O)`}
            onClick={() => void openDocuments()}
            disabled={busy}
          />
        </div>
        {show('insert') ? (
          <div className="toolbar-group" role="group" aria-label={t('toolbar.textShort')} data-group="insert">
            <TbButton
              icon={<IconText />}
              label={t('toolbar.textShort')}
              title={`${t('toolbar.text')} (T)`}
              active={tool === 'text'}
              pressed={tool === 'text'}
              onClick={enterText}
              disabled={noPages}
            />
            <TbButton
              icon={<IconImage />}
              label={t('toolbar.imageShort')}
              title={`${t('toolbar.image')} (I)`}
              onClick={() => void pickAndInsertImages()}
              disabled={busy}
            />
            <TbButton
              icon={<IconSign />}
              label={t('toolbar.signShort')}
              title={`${t('toolbar.sign')} (G)`}
              active={tool === 'sign'}
              pressed={tool === 'sign'}
              onClick={onSign}
              disabled={noPages}
            />
            <button
              ref={measure ? undefined : annotateRef}
              type="button"
              className={`tb-btn with-label${annotateActive ? ' active' : ''}${openMenu === 'annotate' && !measure ? ' open' : ''}`}
              title={t('toolbar.annotateTitle')}
              aria-haspopup="menu"
              aria-expanded={!measure && openMenu === 'annotate'}
              disabled={noPages}
              onClick={() => setOpenMenu((open) => (open === 'annotate' ? null : 'annotate'))}
              tabIndex={measure ? -1 : undefined}
            >
              {tool === 'symbol' ? (
                <IconCheckCircle />
              ) : tool === 'shape' ? (
                <IconShapes />
              ) : (
                <IconHighlighter />
              )}
              <span className="tb-label">{t('toolbar.annotate')}</span>
              <IconChevronDown size={13} />
            </button>
          </div>
        ) : null}
        {show('edit') ? (
          <div className="toolbar-group" role="group" aria-label={t('toolbar.edit')} data-group="edit">
            <TbButton
              icon={<IconSelect />}
              label={t('toolbar.select')}
              title={`${t('toolbar.select')} (V)`}
              active={tool === 'select'}
              pressed={tool === 'select'}
              onClick={enterSelect}
              disabled={noPages}
            />
            <TbButton
              icon={<IconEdit />}
              label={t('toolbar.edit')}
              title={`${t('toolbar.edit')} (E)`}
              active={tool === 'redact'}
              pressed={tool === 'redact'}
              onClick={enterRedact}
              disabled={noPages}
            />
            <TbButton
              icon={<IconMask />}
              label={t('toolbar.mask')}
              title={`${t('toolbar.mask')} (M)`}
              active={tool === 'mask'}
              pressed={tool === 'mask'}
              onClick={enterMask}
              disabled={noPages}
            />
            <TbButton
              icon={<IconUndo />}
              title={`${t('toolbar.undo')} (Z, Ctrl+Z)`}
              onClick={() => useStore.getState().undo()}
              disabled={busy || !canUndo}
            />
            <TbButton
              icon={<IconRedo />}
              title={`${t('toolbar.redo')} (Ctrl+Y, Ctrl+Shift+Z)`}
              onClick={() => useStore.getState().redo()}
              disabled={busy || !canRedo}
            />
          </div>
        ) : null}
        {show('find') ? (
          <span className="tb-subgroup" data-group="find">
            <TbButton
              icon={<IconSearch />}
              label={t('toolbar.search')}
              title={`${t('toolbar.search')} (F, Ctrl+F)`}
              onClick={() => useStore.getState().openSearch()}
              disabled={noPages}
            />
          </span>
        ) : null}
        {show('page') ? (
          <div className="toolbar-group" role="group" aria-label={t('sidebar.pages')} data-group="page">
            <TbButton icon={<IconRotateLeft />} title={t('toolbar.rotateLeft')} onClick={() => rotate('left')} disabled={busy || !selected} />
            <TbButton icon={<IconRotateRight />} title={t('toolbar.rotateRight')} onClick={() => rotate('right')} disabled={busy || !selected} />
            <TbButton
              icon={<IconReorder />}
              label={t('toolbar.reorder')}
              title={t('toolbar.overview')}
              active={overview}
              pressed={overview}
              onClick={onToggleOverview}
              disabled={noPages}
            />
            <span className="tb-divider" aria-hidden="true" />
            <TbButton icon={<IconTrash />} title={t('toolbar.deletePage')} danger onClick={deletePage} disabled={busy || !selected} />
          </div>
        ) : null}
        {show('view') ? (
          <div className="toolbar-group" role="group" aria-label={t('mode.view')} data-group="view">
            <TbButton
              icon={<IconMinus />}
              title={`${t('toolbar.zoomOut')} (Ctrl+-)`}
              onClick={() => useStore.getState().zoomOut()}
              disabled={noPages || zoom <= 0.25}
            />
            <button
              type="button"
              className="tb-btn zoom-value"
              title={`${t('toolbar.fitPage')} (Ctrl+0)`}
              onClick={() => useStore.getState().resetZoom()}
              disabled={noPages}
              tabIndex={measure ? -1 : undefined}
            >
              {Math.round(zoom * 100)}%
            </button>
            <TbButton
              icon={<IconPlus />}
              title={`${t('toolbar.zoomIn')} (Ctrl++)`}
              onClick={() => useStore.getState().zoomIn()}
              disabled={noPages || zoom >= 4}
            />
            <TbButton
              icon={<IconFit />}
              title={`${t('toolbar.fitPage')} (Ctrl+0)`}
              onClick={() => useStore.getState().resetZoom()}
              disabled={noPages}
            />
          </div>
        ) : null}
      </>
    )
  }

  const secondaryToolActive = tool === 'regionOcr' || tool === 'crop'

  function renderSave(measure: boolean): ReactNode {
    return (
      <>
        <button
          ref={measure ? undefined : moreRef}
          type="button"
          className={`tb-btn icon-only more-btn${openMenu === 'more' && !measure ? ' open' : ''}${secondaryToolActive ? ' active has-dot' : ''}`}
          title={t('toolbar.more')}
          aria-label={t('toolbar.more')}
          aria-haspopup="menu"
          aria-expanded={!measure && openMenu === 'more'}
          onClick={() => setOpenMenu((open) => (open === 'more' ? null : 'more'))}
          tabIndex={measure ? -1 : undefined}
        >
          <IconMore />
        </button>
        <button
          ref={measure ? undefined : settingsRef}
          type="button"
          className={`tb-btn icon-only${openMenu === 'settings' && !measure ? ' open' : ''}`}
          title={t('toolbar.settings')}
          aria-label={t('toolbar.settings')}
          aria-haspopup="menu"
          aria-expanded={!measure && openMenu === 'settings'}
          onClick={() => setOpenMenu((open) => (open === 'settings' ? null : 'settings'))}
          tabIndex={measure ? -1 : undefined}
        >
          <IconSettings />
        </button>
        {measure || !collapsed.includes('print') ? (
          <button
            type="button"
            className="tb-btn with-label"
            data-group="print"
            title={`${t('toolbar.print')} (Ctrl+P)`}
            onClick={() => onPrint(false)}
            disabled={noPages}
            tabIndex={measure ? -1 : undefined}
          >
            <IconPrint />
            <span className="tb-label">{t('toolbar.print')}</span>
          </button>
        ) : null}
        <div className="split-btn">
          <button
            type="button"
            className="tb-btn with-label primary split-main"
            title={`${t('toolbar.save')} (Ctrl+S)`}
            onClick={() => void useStore.getState().saveDocument()}
            disabled={noPages}
            tabIndex={measure ? -1 : undefined}
          >
            <span className="tb-label">{t('toolbar.save')}</span>
          </button>
          <button
            ref={measure ? undefined : saveMenuRef}
            type="button"
            className={`tb-btn primary split-caret${openMenu === 'save' && !measure ? ' open' : ''}`}
            title={t('toolbar.saveMethods')}
            aria-label={t('toolbar.saveMethods')}
            aria-haspopup="menu"
            aria-expanded={!measure && openMenu === 'save'}
            onClick={() => setOpenMenu((open) => (open === 'save' ? null : 'save'))}
            disabled={noPages}
            tabIndex={measure ? -1 : undefined}
          >
            <IconChevronDown />
          </button>
        </div>
      </>
    )
  }

  const annotateItems: MenuEntry[] = [
    {
      key: 'symbol',
      label: t('annotate.symbol'),
      icon: <IconCheckCircle />,
      checked: tool === 'symbol',
      disabled: noPages,
      onSelect: enterSymbol
    },
    {
      key: 'highlight',
      label: t('annotate.highlight'),
      icon: <IconHighlighter />,
      shortcut: 'H',
      checked: tool === 'highlight',
      disabled: noPages,
      onSelect: enterHighlight
    },
    {
      key: 'shape',
      label: t('annotate.shape'),
      icon: <IconShapes />,
      checked: tool === 'shape',
      disabled: noPages,
      onSelect: enterShape
    }
  ]

  const saveItems: MenuEntry[] = [
    {
      key: 'print',
      label: t('toolbar.print'),
      icon: <IconPrint />,
      shortcut: 'Ctrl+P',
      onSelect: () => onPrint(false)
    },
    ...(pages.length > 1
      ? [
          {
            key: 'print-page',
            label: t('save.printPage'),
            onSelect: () => onPrint(true)
          }
        ]
      : []),
    { key: 'sep-0', separator: true },
    {
      key: 'append-pages',
      label: t('save.appendPages'),
      onSelect: () => void appendDocuments()
    },
    { key: 'sep-0b', separator: true },
    {
      key: 'save-as',
      label: t('save.saveAs'),
      shortcut: 'Ctrl+Shift+S',
      onSelect: () => void useStore.getState().saveDocumentAs()
    },
    {
      key: 'compress',
      label: t('save.compress'),
      onSelect: () => void useStore.getState().exportPdf()
    },
    {
      key: 'pdf-advanced',
      label: t('save.pdfOptimize'),
      icon: <IconLock />,
      onSelect: onPdfSaveOptions
    },
    {
      key: 'pdf-split',
      label: t('save.pdfSplit'),
      icon: <IconSplit />,
      onSelect: onPdfSplit
    },
    { key: 'sep-1', separator: true },
    { key: 'jpg', label: t('save.jpg'), onSelect: () => void useStore.getState().exportImages({ format: 'jpeg' }) },
    { key: 'png', label: t('save.png'), onSelect: () => void useStore.getState().exportImages({ format: 'png' }) },
    { key: 'docx', label: t('save.word'), onSelect: () => void useStore.getState().exportDocx() }
  ]
  if (pages.length > 1) {
    saveItems.push(
      { key: 'sep-2', separator: true },
      {
        key: 'jpg-page',
        label: t('save.jpgPage'),
        onSelect: () => void useStore.getState().exportImages({ format: 'jpeg', selectedOnly: true })
      },
      {
        key: 'png-page',
        label: t('save.pngPage'),
        onSelect: () => void useStore.getState().exportImages({ format: 'png', selectedOnly: true })
      },
      { key: 'pdf-page', label: t('save.pdfPage'), onSelect: () => void useStore.getState().exportPdf({ selectedOnly: true }) },
      {
        key: 'docx-page',
        label: t('save.wordPage'),
        onSelect: () => void useStore.getState().exportDocx({ selectedOnly: true })
      }
    )
  }
  if (documents.length > 1) {
    saveItems.push(
      { key: 'sep-3', separator: true },
      { key: 'pdf-all', label: t('save.pdfAll'), onSelect: () => void useStore.getState().exportPdfAll() }
    )
  }

  const moreItems: MenuEntry[] = []
  if (collapsed.includes('insert')) {
    moreItems.push(
      { key: 'ins-text', label: t('toolbar.text'), icon: <IconText />, shortcut: 'T', disabled: noPages, onSelect: enterText },
      { key: 'ins-img', label: t('toolbar.image'), icon: <IconImage />, shortcut: 'I', disabled: busy, onSelect: () => void pickAndInsertImages() },
      { key: 'ins-sign', label: t('toolbar.sign'), icon: <IconSign />, shortcut: 'G', disabled: noPages, onSelect: onSign },
      { key: 'ins-sym', label: t('annotate.symbol'), icon: <IconCheckCircle />, disabled: noPages, onSelect: enterSymbol },
      { key: 'ins-hl', label: t('annotate.highlight'), icon: <IconHighlighter />, shortcut: 'H', disabled: noPages, onSelect: enterHighlight },
      { key: 'ins-shape', label: t('annotate.shape'), icon: <IconShapes />, disabled: noPages, onSelect: enterShape }
    )
  }
  if (collapsed.includes('edit')) {
    if (moreItems.length) moreItems.push({ key: 'sep-edit', separator: true })
    moreItems.push(
      { key: 'ed-sel', label: t('toolbar.select'), icon: <IconSelect />, shortcut: 'V', disabled: noPages, onSelect: enterSelect },
      { key: 'ed-red', label: t('toolbar.edit'), icon: <IconEdit />, shortcut: 'E', disabled: noPages, onSelect: enterRedact },
      { key: 'ed-mask', label: t('toolbar.mask'), icon: <IconMask />, shortcut: 'M', disabled: noPages, onSelect: enterMask },
      { key: 'ed-undo', label: t('toolbar.undo'), icon: <IconUndo />, shortcut: 'Ctrl+Z', disabled: busy || !canUndo, onSelect: () => useStore.getState().undo() },
      { key: 'ed-redo', label: t('toolbar.redo'), icon: <IconRedo />, shortcut: 'Ctrl+Y', disabled: busy || !canRedo, onSelect: () => useStore.getState().redo() }
    )
  }
  if (collapsed.includes('find')) {
    if (moreItems.length) moreItems.push({ key: 'sep-find', separator: true })
    moreItems.push({
      key: 'find',
      label: t('toolbar.search'),
      icon: <IconSearch />,
      shortcut: 'F',
      disabled: noPages,
      onSelect: () => useStore.getState().openSearch()
    })
  }
  if (collapsed.includes('print')) {
    moreItems.push({
      key: 'more-print',
      label: t('toolbar.print'),
      icon: <IconPrint />,
      shortcut: 'Ctrl+P',
      disabled: noPages,
      onSelect: () => onPrint(false)
    })
  }
  if (collapsed.includes('page')) {
    if (moreItems.length) moreItems.push({ key: 'sep-page', separator: true })
    moreItems.push(
      { key: 'page-h', heading: t('sidebar.pages') },
      { key: 'rot-l', label: t('toolbar.rotateLeft'), icon: <IconRotateLeft />, disabled: busy || !selected, onSelect: () => rotate('left') },
      { key: 'rot-r', label: t('toolbar.rotateRight'), icon: <IconRotateRight />, disabled: busy || !selected, onSelect: () => rotate('right') },
      { key: 'reorder', label: overview ? t('toolbar.reorderClose') : t('toolbar.reorder'), icon: <IconReorder />, disabled: noPages, onSelect: onToggleOverview },
      { key: 'del', label: t('toolbar.deletePage'), icon: <IconTrash />, danger: true, disabled: busy || !selected, onSelect: deletePage }
    )
  }
  if (collapsed.includes('view')) {
    if (moreItems.length) moreItems.push({ key: 'sep-view', separator: true })
    moreItems.push(
      { key: 'view-h', heading: `${t('mode.view')} · ${Math.round(zoom * 100)}%` },
      { key: 'zoom-out', label: t('toolbar.zoomOut'), icon: <IconMinus />, shortcut: 'Ctrl+-', disabled: noPages || zoom <= 0.25, onSelect: () => useStore.getState().zoomOut() },
      { key: 'zoom-in', label: t('toolbar.zoomIn'), icon: <IconPlus />, shortcut: 'Ctrl++', disabled: noPages || zoom >= 4, onSelect: () => useStore.getState().zoomIn() },
      { key: 'fit', label: t('toolbar.fitPage'), icon: <IconFit />, shortcut: 'Ctrl+0', disabled: noPages, onSelect: () => useStore.getState().resetZoom() }
    )
  }
  if (moreItems.length) moreItems.push({ key: 'sep-tools', separator: true })
  moreItems.push(
    { key: 'tools-h', heading: t('more.toolsHeading') },
    {
      key: 'watermark',
      label: t('more.watermark'),
      icon: <IconWatermark />,
      disabled: noPages,
      onSelect: onWatermark
    },
    {
      key: 'page-numbers',
      label: t('more.pageNumbers'),
      icon: <IconHash />,
      disabled: noPages,
      onSelect: onPageNumbers
    },
    {
      key: 'scan-enhance',
      label: t('more.scanEnhance'),
      icon: <IconScan />,
      disabled: busy || !selected,
      onSelect: onScanEnhance
    },
    { key: 'sep-tools-2', separator: true },
    {
      key: 'region-ocr',
      label: tool === 'regionOcr' ? t('more.regionOcrActive') : t('more.regionOcr'),
      icon: <IconRegionOcr />,
      disabled: noPages,
      onSelect: enterRegionOcr
    },
    {
      key: 'copy-all',
      label: t('more.copyAll'),
      icon: <IconCopyText />,
      shortcut: 'Ctrl+Shift+C',
      disabled: noPages,
      onSelect: () => void useStore.getState().copyPageText()
    },
    {
      key: 'crop',
      label: tool === 'crop' ? t('more.cropActive') : t('more.crop'),
      icon: <IconCrop />,
      shortcut: 'C',
      disabled: busy || !selected,
      onSelect: enterCrop
    }
  )

  const settingsItems: MenuEntry[] = [
    { key: 'settings-h', heading: t('settings.title') },
    {
      key: 'continuous',
      label: t('more.viewContinuous'),
      icon: <IconScroll />,
      checked: viewMode === 'continuous',
      onSelect: () => setViewMode(viewMode === 'continuous' ? 'single' : 'continuous')
    },
    {
      key: 'theme',
      label: theme === 'dark' ? t('more.themeLight') : t('more.themeDark'),
      icon: theme === 'dark' ? <IconSun /> : <IconMoon />,
      onSelect: () => setTheme(theme === 'dark' ? 'light' : 'dark')
    },
    {
      key: 'lang',
      label: t('more.language'),
      icon: <IconGlobe />,
      onSelect: () => setLang(lang === 'ko' ? 'en' : 'ko')
    },
    { key: 'sep-help', separator: true },
    {
      key: 'shortcuts',
      label: t('settings.shortcuts'),
      icon: <IconHelp />,
      shortcut: 'F1',
      onSelect: onShortcuts
    },
    {
      key: 'about',
      label: t('settings.about'),
      icon: <img src={appIcon} alt="" width="16" height="16" draggable={false} />,
      onSelect: onAbout
    }
  ]

  return (
    <header ref={headerRef} className="toolbar">
      <div className="toolbar-row">
        {renderGroups(collapsed, false)}
        <div className="toolbar-end">{renderSave(false)}</div>
      </div>
      <div ref={measureRef} className="toolbar-row toolbar-measure" aria-hidden="true" inert>
        {renderGroups([], true)}
        <div className="toolbar-end">{renderSave(true)}</div>
      </div>
      {openMenu === 'annotate' ? (
        <ToolbarMenu
          anchorRef={annotateRef}
          label={t('toolbar.annotate')}
          align="left"
          items={annotateItems}
          onClose={() => setOpenMenu(null)}
        />
      ) : null}
      {openMenu === 'save' ? (
        <ToolbarMenu anchorRef={saveMenuRef} label={t('toolbar.saveMethods')} items={saveItems} onClose={() => setOpenMenu(null)} />
      ) : null}
      {openMenu === 'more' ? (
        <ToolbarMenu anchorRef={moreRef} label={t('toolbar.more')} items={moreItems} onClose={() => setOpenMenu(null)} />
      ) : null}
      {openMenu === 'settings' ? (
        <ToolbarMenu
          anchorRef={settingsRef}
          label={t('toolbar.settings')}
          items={settingsItems}
          onClose={() => setOpenMenu(null)}
        />
      ) : null}
    </header>
  )
}
