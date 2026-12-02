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

function SortablePage({ page, selected }: { page: PageItem; selected: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: page.id })
  const index = useStore((s) => s.pages.findIndex((item) => item.id === page.id))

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
      <img src={page.imageUrl} alt={`${index + 1}페이지`} />
      <div className="page-meta">
        <span>{index + 1}</span>
      </div>
    </button>
  )
}

export function PageList() {
  const pages = useStore((s) => s.pages)
  const selectedId = useStore((s) => s.selectedId)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  useEffect(() => {
    document.querySelector('.page-card.selected')?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  function onDragEnd(event: DragEndEvent): void {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const ids = pages.map((page) => page.id)
    const oldIndex = ids.indexOf(String(active.id))
    const newIndex = ids.indexOf(String(over.id))
    useStore.getState().reorder(arrayMove(ids, oldIndex, newIndex))
  }

  return (
    <aside className="sidebar">
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={pages.map((page) => page.id)} strategy={verticalListSortingStrategy}>
          {pages.map((page) => (
            <SortablePage key={page.id} page={page} selected={page.id === selectedId} />
          ))}
        </SortableContext>
      </DndContext>
    </aside>
  )
}
