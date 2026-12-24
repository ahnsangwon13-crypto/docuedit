import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent
} from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { PageItem } from '../types'
import { useStore } from '../store'
import { useT } from '../lib/i18n'
import { BLANK_IMAGE, useThumbnail } from '../lib/thumbs'
import { IconCheckSquare, IconExport, IconRotateLeft, IconRotateRight, IconTrash } from './icons'

function reorderGroup(ids: string[], group: string[], overId: string): string[] {
  const groupSet = new Set(group)
  const ordered = ids.filter((id) => groupSet.has(id))
  if (ordered.length === 0 || groupSet.has(overId)) return ids
  const rest = ids.filter((id) => !groupSet.has(id))
  const at = rest.indexOf(overId)
  if (at < 0) return ids
  const first = ids.indexOf(ordered[0])
  const over = ids.indexOf(overId)
  rest.splice(over > first ? at + 1 : at, 0, ...ordered)
  return rest
}

function OverviewCard({
  page,
  index,
  selected,
  grouped,
  onPick,
  onOpen
}: {
  page: PageItem
  index: number
  selected: boolean
  grouped: boolean
  onPick: (id: string, event: MouseEvent) => void
  onOpen: (id: string) => void
}) {
  const t = useT()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id })
  const thumb = useThumbnail(page.imageUrl)

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`overview-card${selected ? ' selected' : ''}${isDragging || grouped ? ' dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      aria-selected={selected}
      onClick={(event) => onPick(page.id, event)}
      onDoubleClick={() => onOpen(page.id)}
      {...attributes}
      {...listeners}
    >
      <img
        src={thumb ?? BLANK_IMAGE}
        alt={t('page.n', { n: index + 1 })}
        draggable={false}
        style={{ aspectRatio: `${page.width} / ${page.height}` }}
      />
      <span>{index + 1}</span>
    </button>
  )
}

export function PageOverview({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT()
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)
  const [selected, setSelected] = useState<string[]>(() => (selectedId ? [selectedId] : []))
  const anchorId = useRef<string | null>(selectedId)
  const dragged = useRef(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  useEffect(() => {
    const ids = new Set(pages.map((page) => page.id))
    setSelected((prev) => {
      const next = prev.filter((id) => ids.has(id))
      if (next.length > 0) return next
      const current = useStore.getState().selectedId
      if (current && ids.has(current)) return [current]
      return pages[0] ? [pages[0].id] : []
    })
    if (anchorId.current && !ids.has(anchorId.current)) anchorId.current = pages[0]?.id ?? null
  }, [pages])

  function onPick(id: string, event: MouseEvent): void {
    if (dragged.current) {
      dragged.current = false
      return
    }
    const ids = pages.map((page) => page.id)
    if (event.shiftKey && anchorId.current) {
      const start = ids.indexOf(anchorId.current)
      const end = ids.indexOf(id)
      if (start >= 0 && end >= 0) {
        const [from, to] = start < end ? [start, end] : [end, start]
        setSelected(ids.slice(from, to + 1))
        useStore.getState().selectPage(id)
        return
      }
    }
    if (event.ctrlKey || event.metaKey) {
      setSelected((prev) => {
        if (prev.includes(id)) {
          const next = prev.filter((item) => item !== id)
          return next.length > 0 ? next : [id]
        }
        return [...prev, id]
      })
      anchorId.current = id
      useStore.getState().selectPage(id)
      return
    }
    setSelected([id])
    anchorId.current = id
    useStore.getState().selectPage(id)
  }

  function onDragStart(event: DragStartEvent): void {
    dragged.current = true
    const id = String(event.active.id)
    setDragId(id)
    if (!selected.includes(id)) {
      setSelected([id])
      anchorId.current = id
      useStore.getState().selectPage(id)
    }
  }

  function onDragEnd(event: DragEndEvent): void {
    setDragId(null)
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = pages.map((page) => page.id)
    const activeId = String(active.id)
    const overId = String(over.id)
    const oldIndex = ids.indexOf(activeId)
    const newIndex = ids.indexOf(overId)
    if (oldIndex < 0 || newIndex < 0) return
    const group = selected.includes(activeId) ? ids.filter((id) => selected.includes(id)) : [activeId]
    const next = group.length > 1 ? reorderGroup(ids, group, overId) : arrayMove(ids, oldIndex, newIndex)
    useStore.getState().reorder(next)
  }

  const moving = dragId && selected.includes(dragId) ? new Set(selected) : new Set<string>()

  return (
    <div className="overview" role="listbox" aria-label={t('overview.ariaLabel')} aria-multiselectable="true">
      <div className="overview-toolbar">
        <p className="overview-hint">{t('overview.hint')}</p>
        <div className="overview-actions">
          <span className="overview-count">{t('overview.selectedCount', { count: selected.length })}</span>
          <button
            type="button"
            onClick={() => setSelected(selected.length === pages.length ? (pages[0] ? [pages[0].id] : []) : pages.map((p) => p.id))}
          >
            <IconCheckSquare />
            <span>{selected.length === pages.length ? t('overview.deselectAll') : t('overview.selectAll')}</span>
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => void useStore.getState().rotatePages(selected, 'left')}
          >
            <IconRotateLeft />
            <span>{t('toolbar.rotateLeft')}</span>
          </button>
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => void useStore.getState().rotatePages(selected, 'right')}
          >
            <IconRotateRight />
            <span>{t('toolbar.rotateRight')}</span>
          </button>
          <button
            type="button"
            className="primary"
            disabled={selected.length === 0}
            onClick={() => void useStore.getState().exportSelectedPagesPdf(selected)}
          >
            <IconExport />
            <span>{t('overview.exportSelected')}</span>
          </button>
          <button
            type="button"
            className="danger"
            disabled={selected.length === 0}
            onClick={() => useStore.getState().deletePages(selected)}
          >
            <IconTrash />
            <span>{t('overview.deleteSelected')}</span>
          </button>
        </div>
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragId(null)}
      >
        <SortableContext items={pages.map((page) => page.id)} strategy={rectSortingStrategy}>
          <div className="overview-grid">
            {pages.map((page, index) => (
              <OverviewCard
                key={page.id}
                page={page}
                index={index}
                selected={selected.includes(page.id)}
                grouped={moving.has(page.id) && page.id !== dragId}
                onPick={onPick}
                onOpen={onOpen}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  )
}
