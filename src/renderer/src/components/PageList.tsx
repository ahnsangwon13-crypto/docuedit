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
import { useEffect } from 'react'
import type { PageItem } from '../types'
import { useStore } from '../store'
import { appendDocuments } from '../lib/tools'
import { BLANK_IMAGE, useThumbnail } from '../lib/thumbs'
import { IconPlus, IconSidebar } from './icons'

interface PageListProps {
  collapsed: boolean
  onToggleCollapse: () => void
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

export function PageList({ collapsed, onToggleCollapse }: PageListProps) {
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  useEffect(() => {
    if (collapsed) return
    document.querySelector('.page-card.selected')?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, collapsed])

  function onDragEnd(event: DragEndEvent): void {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = pages.map((page) => page.id)
    const oldIndex = ids.indexOf(String(active.id))
    const newIndex = ids.indexOf(String(over.id))
    useStore.getState().reorder(arrayMove(ids, oldIndex, newIndex))
  }

  if (collapsed) {
    return (
      <aside className="sidebar-collapsed-rail" aria-label="페이지 목록 (접힘)">
        <button
          type="button"
          className="sidebar-toggle-btn"
          title="페이지 목록 펼치기 (Ctrl+B)"
          aria-label="페이지 목록 펼치기"
          onClick={onToggleCollapse}
        >
          <IconSidebar size={16} />
        </button>
      </aside>
    )
  }

  return (
    <aside className="sidebar" aria-label="페이지 목록">
      <div className="sidebar-header">
        <span className="sidebar-title">페이지 ({pages.length})</span>
        <button
          type="button"
          className="sidebar-toggle-btn"
          title="페이지 목록 접기 (Ctrl+B)"
          aria-label="페이지 목록 접기"
          onClick={onToggleCollapse}
        >
          <IconSidebar size={16} />
        </button>
      </div>
      <div className="sidebar-list">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={pages.map((page) => page.id)} strategy={verticalListSortingStrategy}>
            {pages.map((page) => (
              <SortablePage key={page.id} page={page} selected={page.id === selectedId} />
            ))}
          </SortableContext>
        </DndContext>
      </div>
      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-add-btn"
          title="현재 문서 뒤에 PDF나 이미지 페이지 추가"
          onClick={() => void appendDocuments()}
        >
          <IconPlus />
          <span>페이지 추가</span>
        </button>
      </div>
    </aside>
  )
}
