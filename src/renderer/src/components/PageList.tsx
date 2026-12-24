import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useState, type ReactNode } from 'react'
import type { PageItem, PdfOutlineItem } from '../types'
import { useStore } from '../store'
import { useT } from '../lib/i18n'
import { setViewMode, useViewMode } from '../lib/prefs'
import { appendDocuments } from '../lib/tools'
import { BLANK_IMAGE, useThumbnail } from '../lib/thumbs'
import { IconPlus, IconReorder, IconScroll, IconSidebar } from './icons'

interface PageListProps {
  collapsed: boolean
  onToggleCollapse: () => void
  overview: boolean
  onToggleOverview: () => void
}

function SortablePage({ page, selected }: { page: PageItem; selected: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: page.id })
  const index = useStore((s) => s.pages.findIndex((item) => item.id === page.id))
  const thumb = useThumbnail(page.imageUrl)

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`page-card ${selected ? 'selected' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={() => useStore.getState().selectPage(page.id)}
      {...attributes}
      {...listeners}
    >
      <img src={thumb ?? BLANK_IMAGE} alt={`${index + 1}페이지`} style={{ aspectRatio: `${page.width} / ${page.height}` }} />
      <div className="page-meta">
        <span>{index + 1}</span>
      </div>
    </button>
  )
}

function OutlineBranch({
  items,
  depth,
  activePageNumber,
  onJump
}: {
  items: PdfOutlineItem[]
  depth: number
  activePageNumber: number
  onJump: (pageNumber: number) => void
}): ReactNode {
  return items.map((item, idx) => (
    <div key={`${depth}-${idx}-${item.title}`}>
      <button
        type="button"
        className={`outline-item${activePageNumber === item.pageNumber ? ' active' : ''}`}
        style={{ paddingLeft: 10 + depth * 12 }}
        title={`${item.title} (${item.pageNumber})`}
        onClick={() => onJump(item.pageNumber)}
      >
        <span className="outline-item-title">{item.title}</span>
        <span className="outline-item-page">{item.pageNumber}</span>
      </button>
      {item.children?.length ? (
        <OutlineBranch
          items={item.children}
          depth={depth + 1}
          activePageNumber={activePageNumber}
          onJump={onJump}
        />
      ) : null}
    </div>
  ))
}

export function PageList({ collapsed, onToggleCollapse, overview, onToggleOverview }: PageListProps) {
  const t = useT()
  const activeDoc = useStore((s) => s.documents.find((doc) => doc.id === s.activeDocId))
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)
  const viewMode = useViewMode()
  const outline = activeDoc?.outline
  const hasOutline = Boolean(outline && outline.length > 0)
  const [tab, setTab] = useState<'pages' | 'outline'>('pages')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  useEffect(() => {
    if (!hasOutline && tab === 'outline') setTab('pages')
  }, [hasOutline, tab, activeDoc?.id])

  useEffect(() => {
    if (collapsed || tab !== 'pages') return
    document.querySelector('.page-card.selected')?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, collapsed, tab])

  function onDragEnd(event: DragEndEvent): void {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = pages.map((page) => page.id)
    const oldIndex = ids.indexOf(String(active.id))
    const newIndex = ids.indexOf(String(over.id))
    useStore.getState().reorder(arrayMove(ids, oldIndex, newIndex))
  }

  const activePageNumber = Math.max(1, pages.findIndex((p) => p.id === selectedId) + 1)

  if (collapsed) {
    return (
      <aside className="sidebar-collapsed-rail" aria-label={t('sidebar.pages')}>
        <button
          type="button"
          className="sidebar-toggle-btn"
          title={t('sidebar.expand')}
          aria-label={t('sidebar.expand')}
          onClick={onToggleCollapse}
        >
          <IconSidebar size={16} />
        </button>
        <button
          type="button"
          className={`sidebar-toggle-btn${overview ? ' active' : ''}`}
          title={t('toolbar.reorder')}
          aria-label={t('toolbar.reorder')}
          aria-pressed={overview}
          onClick={onToggleOverview}
          disabled={pages.length === 0}
        >
          <IconReorder size={15} />
        </button>
      </aside>
    )
  }

  return (
    <aside className="sidebar" aria-label={t('sidebar.pages')}>
      <div className="sidebar-header">
        {hasOutline ? (
          <div className="sidebar-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'pages'}
              className={`sidebar-tab${tab === 'pages' ? ' active' : ''}`}
              onClick={() => setTab('pages')}
            >
              {t('sidebar.pages')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'outline'}
              className={`sidebar-tab${tab === 'outline' ? ' active' : ''}`}
              onClick={() => setTab('outline')}
            >
              {t('sidebar.outline')}
            </button>
          </div>
        ) : (
          <span className="sidebar-title">
            {t('sidebar.pages')} ({pages.length})
          </span>
        )}
        <div className="sidebar-header-actions">
          <button
            type="button"
            className={`sidebar-toggle-btn${viewMode === 'continuous' ? ' active' : ''}`}
            title={viewMode === 'continuous' ? t('sidebar.viewSingle') : t('sidebar.viewContinuous')}
            aria-label={viewMode === 'continuous' ? t('sidebar.viewSingle') : t('sidebar.viewContinuous')}
            aria-pressed={viewMode === 'continuous'}
            onClick={() => setViewMode(viewMode === 'continuous' ? 'single' : 'continuous')}
          >
            <IconScroll size={15} />
          </button>
          <button
            type="button"
            className={`sidebar-toggle-btn${overview ? ' active' : ''}`}
            title={t('toolbar.reorder')}
            aria-label={t('toolbar.reorder')}
            aria-pressed={overview}
            onClick={onToggleOverview}
            disabled={pages.length === 0}
          >
            <IconReorder size={15} />
          </button>
          <button
            type="button"
            className="sidebar-toggle-btn"
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            onClick={onToggleCollapse}
          >
            <IconSidebar size={16} />
          </button>
        </div>
      </div>
      {tab === 'outline' && outline?.length ? (
        <div className="sidebar-list outline-list" role="tree" aria-label={t('sidebar.outline')}>
          <OutlineBranch
            items={outline}
            depth={0}
            activePageNumber={activePageNumber}
            onJump={(pageNumber) => {
              const target = pages[pageNumber - 1]
              if (target) useStore.getState().selectPage(target.id)
            }}
          />
        </div>
      ) : (
        <div className="sidebar-list">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={pages.map((page) => page.id)} strategy={verticalListSortingStrategy}>
              {pages.map((page) => (
                <SortablePage key={page.id} page={page} selected={page.id === selectedId} />
              ))}
            </SortableContext>
          </DndContext>
        </div>
      )}
      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-add-btn"
          title={t('sidebar.addPagesTitle')}
          onClick={() => void appendDocuments()}
        >
          <IconPlus />
          <span>{t('sidebar.addPages')}</span>
        </button>
      </div>
    </aside>
  )
}
