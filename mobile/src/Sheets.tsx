import { closestCenter, DndContext, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, rectSortingStrategy, SortableContext, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { formatMb } from '../../src/renderer/src/lib/export'
import { cancelPdfPassword, getPasswordPromptState, submitPdfPassword, subscribePasswordPrompt } from '../../src/renderer/src/lib/passwordPrompt'
import { useThumbnail } from '../../src/renderer/src/lib/thumbs'
import type { PageItem, PiiKind } from '../../src/renderer/src/types'
import { canShare, save, share } from './deliver'
import { isItem } from './items'
import { ItemShape } from './ItemViews'
import { useApp, type SavedPdf } from './store'

/** `steady` and `top` sheets hold something the user made, so a stray tap beside them does not close them. */
export function Sheet({ title, onClose, place, children }: { title: string; onClose: () => void; place?: 'top' | 'steady'; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={place === 'top' ? 'sheet at-top' : 'sheet'}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => event.target === dialog.current && !place && onClose()}
    >
      <div className="sheet-body">
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="text-button" onClick={onClose}>
            닫기
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Thumb({ page }: { page: PageItem }) {
  const url = useThumbnail(page.imageUrl)
  return (
    <span className="thumb" style={{ aspectRatio: `${page.width} / ${page.height}` }}>
      {url ? <img src={url} alt="" draggable={false} /> : null}
      {page.overlays.map((o) => (
        <i
          key={o.id}
          className={isItem(o) ? 'item' : o.type === 'erase' && o.color === '#ffffff' ? 'white' : undefined}
          style={{
            left: `${(o.x / page.width) * 100}%`,
            top: `${(o.y / page.height) * 100}%`,
            width: `${(o.width / page.width) * 100}%`,
            height: `${(o.height / page.height) * 100}%`
          }}
        >
          {isItem(o) ? <ItemShape item={o} page={page} /> : null}
        </i>
      ))}
    </span>
  )
}

const KINDS: [PiiKind, string][] = [
  ['rrn', '주민번호 뒷자리'],
  ['phone', '전화번호'],
  ['account', '계좌번호'],
  ['bizno', '사업자번호'],
  ['email', '이메일']
]

export function AutoMaskSheet({ onClose }: { onClose: () => void }) {
  const autoMask = useApp((s) => s.autoMask)
  const [kinds, setKinds] = useState<PiiKind[]>(['rrn'])
  return (
    <Sheet title="자동으로 가리기" onClose={onClose}>
      <div className="choices">
        {KINDS.map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            className="choice"
            aria-pressed={kinds.includes(kind)}
            onClick={() => setKinds((now) => (now.includes(kind) ? now.filter((k) => k !== kind) : [...now, kind]))}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hint">사진이나 스캔본은 놓치는 번호가 있을 수 있습니다. 가린 뒤 꼭 확인해 주세요.</p>
      <button
        type="button"
        className="primary"
        disabled={!kinds.length}
        onClick={() => {
          onClose()
          void autoMask(kinds)
        }}
      >
        모든 페이지에서 찾아 가리기
      </button>
    </Sheet>
  )
}

function SortablePage({ page, number, onOpen }: { page: PageItem; number: number; onOpen: () => void }) {
  const removePage = useApp((s) => s.removePage)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id })
  return (
    <li ref={setNodeRef} className={isDragging ? 'dragging' : ''} style={{ transform: CSS.Transform.toString(transform), transition }}>
      <button type="button" className="tile" onClick={onOpen} aria-label={`${number}쪽 보기`} {...attributes} {...listeners}>
        <Thumb page={page} />
      </button>
      <div className="tile-foot">
        <span>{number}</span>
        <button type="button" className="text-button" onClick={() => removePage(page.id)} aria-label={`${number}쪽 삭제`}>
          삭제
        </button>
      </div>
    </li>
  )
}

export function PagesSheet({ onClose, onAdd }: { onClose: () => void; onAdd: () => void }) {
  const { pages, reorder, goTo } = useApp()
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } })
  )
  useEffect(() => {
    if (!pages.length) onClose()
  }, [pages.length, onClose])
  const end = ({ active, over }: DragEndEvent): void => {
    if (!over || active.id === over.id) return
    const ids = pages.map((page) => page.id)
    reorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))
  }
  return (
    <Sheet title={`페이지 ${pages.length}쪽`} onClose={onClose}>
      <p className="hint">길게 눌러 끌면 순서가 바뀝니다.</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={end}>
        <SortableContext items={pages.map((page) => page.id)} strategy={rectSortingStrategy}>
          <ul className="tiles">
            {pages.map((page, i) => (
              <SortablePage
                key={page.id}
                page={page}
                number={i + 1}
                onOpen={() => {
                  goTo(i)
                  onClose()
                }}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <button type="button" className="secondary" onClick={onAdd}>
        서류 더 넣기
      </button>
    </Sheet>
  )
}

const MB = 1024 * 1024
const SIZES: [string, number][] = [
  ['줄이지 않음', Infinity],
  ['20MB 이하', 20 * MB],
  ['10MB 이하', 10 * MB],
  ['5MB 이하', 5 * MB],
  ['2MB 이하', 2 * MB]
]

function sizeText(bytes: number): string {
  return bytes < 0.95 * MB ? `${Math.max(1, Math.round(bytes / 1024))}KB` : formatMb(bytes)
}

export function SaveSheet({ onClose }: { onClose: () => void }) {
  const { pages, makePdf, setToast } = useApp()
  const [name, setName] = useState(() => pages[0]?.sourceName.replace(/\.[^.]+$/, '') || '서류')
  const [limit, setLimit] = useState(Infinity)
  const [saved, setSaved] = useState<SavedPdf | null>(null)
  const [confirmUnlock, setConfirmUnlock] = useState(false)
  const masks = pages.reduce((sum, page) => sum + page.overlays.filter((o) => o.type === 'erase').length, 0)
  const sourcePassword = pages.find((page) => Boolean(page.sourcePassword))?.sourcePassword

  const keep = (file: File): void =>
    void save(file).then(
      (stored) => stored && setToast('휴대폰에 저장했습니다.'),
      () => setToast('저장하지 못했습니다. 남은 저장 공간을 확인해 주세요.')
    )
  // Sharing has to start from a tap, so the finished file waits here for one.
  if (saved) {
    const shareable = canShare(saved.file)
    return (
      <Sheet title="PDF를 만들었습니다" onClose={onClose}>
        <p className="result">
          <strong>{saved.file.name}</strong>
          <span>
            {pages.length}쪽, {sizeText(saved.file.size)}
            {masks ? `, 가린 곳 ${masks}곳` : ''}
            {saved.encrypted ? ', 암호 유지' : ''}
          </span>
        </p>
        {saved.withinLimit ? null : (
          <p className="warning">고른 크기까지 줄이지 못했습니다. 가장 작게 만든 파일입니다.</p>
        )}
        {shareable ? (
          <button
            type="button"
            className="primary"
            onClick={() =>
              void share(saved.file).catch(() => setToast('보내지 못했습니다. 휴대폰에 저장해 주세요.'))
            }
          >
            보내기
          </button>
        ) : null}
        <button type="button" className={shareable ? 'secondary' : 'primary'} onClick={() => keep(saved.file)}>
          휴대폰에 저장
        </button>
      </Sheet>
    )
  }

  if (confirmUnlock && sourcePassword) {
    return (
      <Sheet title="암호 해제 확인" onClose={() => setConfirmUnlock(false)}>
        <p className="hint">암호가 걸려 있는 파일입니다. 암호를 해제하여 저장하시겠습니까?</p>
        <button
          type="button"
          className="primary"
          onClick={() =>
            void makePdf(name, limit, { clearSourcePassword: true }).then((result) => {
              setConfirmUnlock(false)
              if (result) setSaved(result)
            })
          }
        >
          암호 해제하여 저장
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() =>
            void makePdf(name, limit, { password: sourcePassword }).then((result) => {
              setConfirmUnlock(false)
              if (result) setSaved(result)
            })
          }
        >
          암호 유지
        </button>
      </Sheet>
    )
  }

  return (
    <Sheet title="PDF로 저장" onClose={onClose}>
      <label className="field">
        <span>파일 이름</span>
        <input value={name} maxLength={80} enterKeyHint="done" onChange={(event) => setName(event.target.value)} />
      </label>
      <fieldset className="field">
        <legend>파일 크기</legend>
        <div className="choices">
          {SIZES.map(([label, bytes]) => (
            <button key={label} type="button" className="choice" aria-pressed={limit === bytes} onClick={() => setLimit(bytes)}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <button
        type="button"
        className="primary"
        onClick={() => {
          if (sourcePassword) {
            setConfirmUnlock(true)
            return
          }
          void makePdf(name, limit).then((result) => result && setSaved(result))
        }}
      >
        {pages.length}쪽을 PDF로 만들기
      </button>
    </Sheet>
  )
}

export function PasswordSheet() {
  const prompt = useSyncExternalStore(subscribePasswordPrompt, getPasswordPromptState)
  const [value, setValue] = useState('')
  useEffect(() => setValue(''), [prompt])
  if (!prompt) return null
  return (
    <Sheet title="비밀번호가 걸린 PDF입니다" onClose={cancelPdfPassword}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (value) submitPdfPassword(value)
        }}
      >
        <label className="field">
          <span>{prompt.fileName}</span>
          <input type="password" autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
        </label>
        {prompt.incorrect ? <p className="warning">비밀번호가 맞지 않습니다. 다시 입력해 주세요.</p> : null}
        <button type="submit" className="primary" disabled={!value}>
          열기
        </button>
      </form>
    </Sheet>
  )
}
