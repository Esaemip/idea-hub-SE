import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent, type Ref, type ReactNode } from 'react'
import { MAX_GROUP_NAME_LENGTH, MAX_IDEA_LENGTH, hasVisibleText, validateGroupName } from '../domain/board'
import {
  NOTE_WIDTH, ROW_NOTE_HEIGHT, ROW_NOTE_WIDTH, UNCLASSIFIED_THEME, WORLD_WIDTH, YELLOW_PAPER,
  canvasHeight, columnsForWidth, layoutNotes, positionKey, tilt, topicTheme, ZOOM_STEPS,
  type Point, type SavedPosition, type TopicTheme,
} from '../domain/layout'
import type { Idea, IdeaGroup } from '../types'
import { AddGroupForm } from './AddGroupForm'
import type { BoardView } from './BoardTopBar'
import { ChevronIcon, PencilIcon } from './Icons'
import { isComposing } from '../domain/keyboard'
import { StickyNote, type NoteBox } from './StickyNote'
import type { CanvasTool } from './ToolPanel'

export interface BoardCanvasHandle { revealFavorite: (id: string) => void }

interface BoardCanvasProps {
  ref?: Ref<BoardCanvasHandle>
  draftKey: string
  view: BoardView
  ideas: Idea[]
  groups: IdeaGroup[]
  classified: boolean
  savedPositions: Record<string, SavedPosition>
  zoom: number
  onZoomStep: (direction: number) => void
  /** Space kept free above the canvas for the floating top bar (it wraps to two lines on phones). */
  topOffset: number
  tool: CanvasTool
  hits: Set<string> | null
  groupHits: Set<string> | null
  locked: boolean
  lastQuickId: string | null
  onCreate: (text: string) => void
  onPlace: (changes: Record<string, SavedPosition>) => void
  onUpdate: (idea: Idea, text: string) => Promise<void>
  onDelete: (idea: Idea) => Promise<void>
  onDeleteGroup: (id: string, name: string) => void
  onFavorite: (id: string) => void
  onMove: (idea: Idea, groupId: string | null) => Promise<void>
  onRenameGroup: (groupId: string, name: string) => Promise<boolean>
  onAddGroup: (name: string) => Promise<boolean>
}

interface Row {
  key: string
  group: IdeaGroup | null
  theme: TopicTheme
  ideas: Idea[]
  headY: number
  boxY: number
  boxH: number
}

const WORLD_LEFT = 24
const UNCLASSIFIED_KEY = '__unclassified__'

const groupKey = (groupId: string | null) => groupId ?? UNCLASSIFIED_KEY

export function BoardCanvas(props: BoardCanvasProps) {
  const { ref, onAddGroup, view, ideas, groups, classified, savedPositions, zoom, tool, hits, locked } = props
  const WORLD_TOP = props.topOffset
  const isCards = view === 'cards'
  const draftKey = 'idea-hub.draft.' + props.draftKey
  const [quickText, setQuickText] = useState(() => {
    try { return sessionStorage.getItem(draftKey) ?? '' } catch { return '' }
  })
  useEffect(() => {
    try {
      if (quickText) sessionStorage.setItem(draftKey, quickText)
      else sessionStorage.removeItem(draftKey)
    } catch { /* The composer still works without browser storage. */ }
  }, [draftKey, quickText])
  const quickRef = useRef<HTMLTextAreaElement>(null)
  const [editing, setEditing] = useState<{ idea: Idea; text: string } | null>(null)
  const [selectedState, setSelectedId] = useState<string | null>(null)
  const [shownView, setShownView] = useState(view)
  if (shownView !== view) {
    setShownView(view)
    setEditing(null)
    setSelectedId(null)
  }
  // A new view starts at the top-left instead of wherever the previous view was scrolled to.
  useEffect(() => { scrollRef.current?.scrollTo?.({ left: 0, top: 0 }) }, [view])
  const editingId = editing?.idea.id
  const selectedId = locked ? null : selectedState
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [renaming, setRenaming] = useState<{ id: string; name: string; error: string } | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const [camera, setCamera] = useState<Point>({ x: 0, y: 0 })
  const [dragged, setDragged] = useState<(Point & { id: string; swapId?: string }) | null>(null)
  const gesture = useRef<{ pointer: number; start: Point; origin: Point; idea?: Idea; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  const themes = useMemo(() => new Map(groups.map((group, index) => [group.id, topicTheme(index)])), [groups])
  const themeOf = useCallback((groupId: string | null) => (groupId ? themes.get(groupId) : undefined) ?? UNCLASSIFIED_THEME, [themes])
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = () => setViewport({ width: el.clientWidth, height: el.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const columns = columnsForWidth(viewport.width - WORLD_LEFT - 76, zoom)
  const notes = useMemo(() => layoutNotes(ideas, savedPositions, columns), [ideas, savedPositions, columns])
  const wheelAnchor = useRef<{ screen: Point; offset: Point; cardId?: string } | null>(null)
  const { onZoomStep } = props
  useEffect(() => {
    const canvas = scrollRef.current
    if (!canvas) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const direction = -Math.sign(event.deltaY)
      if (!direction || (direction > 0 && zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1])
        || (direction < 0 && zoom === ZOOM_STEPS[0])) return
      const world = worldRef.current
      if (isCards && world) {
        const rect = world.getBoundingClientRect()
        const bounds = canvas.getBoundingClientRect()
        const cardId = (event.target as Element).closest<HTMLElement>('[data-idea-id]')?.dataset.ideaId
        const card = cardId ? notes.get(cardId) : undefined
        wheelAnchor.current = {
          screen: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
          offset: { x: (event.clientX - rect.left) / zoom - (card?.x ?? 0), y: (event.clientY - rect.top) / zoom - (card?.y ?? 0) },
          cardId,
        }
      }
      onZoomStep(direction)
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => canvas.removeEventListener('wheel', wheel)
  }, [isCards, zoom, notes, onZoomStep])
  useLayoutEffect(() => {
    const anchor = wheelAnchor.current
    if (!anchor) return
    wheelAnchor.current = null
    const card = anchor.cardId ? notes.get(anchor.cardId) : undefined
    setCamera({
      x: anchor.screen.x - WORLD_LEFT - (anchor.offset.x + (card?.x ?? 0)) * zoom,
      y: anchor.screen.y - WORLD_TOP - (anchor.offset.y + (card?.y ?? 0)) * zoom,
    })
  }, [zoom, notes, WORLD_TOP])

  // Topic rows: every saved group, then 미분류 at the bottom like the design.
  const rows = useMemo(() => {
    const byGroup = new Map<string, Idea[]>()
    const oldestFirst = [...ideas].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    for (const idea of oldestFirst) byGroup.set(groupKey(idea.groupId), [...(byGroup.get(groupKey(idea.groupId)) ?? []), idea])
    const result: Row[] = []
    let y = 28
    const push = (group: IdeaGroup | null, members: Idea[]) => {
      const key = group?.id ?? UNCLASSIFIED_KEY
      const closed = Boolean(collapsed[key])
      const lines = closed ? 0 : Math.max(1, Math.ceil(members.length / 6))
      const boxY = y + 42
      const boxH = closed ? 0 : 22 + lines * 176
      result.push({ key, group, theme: group ? themeOf(group.id) : UNCLASSIFIED_THEME, ideas: members, headY: y, boxY, boxH })
      y = boxY + boxH + (closed ? 6 : 26)
    }
    groups.forEach((group) => push(group, byGroup.get(group.id) ?? []))
    const unclassified = byGroup.get(UNCLASSIFIED_KEY) ?? []
    if (unclassified.length) push(null, unclassified)
    return { rows: result, bottom: y }
  }, [collapsed, groups, ideas, themeOf])

  const rowBoxes = useMemo(() => {
    const boxes = new Map<string, NoteBox>()
    for (const row of rows.rows) {
      const closed = Boolean(collapsed[row.key])
      row.ideas.forEach((idea, index) => {
        boxes.set(idea.id, closed
          ? { x: 58, y: row.boxY - 30, w: ROW_NOTE_WIDTH, h: ROW_NOTE_HEIGHT, hidden: true }
          : { x: 58 + (index % 6) * 206, y: row.boxY + 18 + Math.floor(index / 6) * 176, w: ROW_NOTE_WIDTH, h: ROW_NOTE_HEIGHT })
      })
    }
    return boxes
  }, [collapsed, rows])

  const worldHeight = isCards ? canvasHeight(notes.values()) : Math.max(780, rows.bottom + 120)

  // ---- canvas pointer handling ----
  const localPoint = (event: { clientX: number; clientY: number; currentTarget: HTMLElement }): Point => {
    const rect = (worldRef.current ?? event.currentTarget).getBoundingClientRect()
    return { x: Math.round((event.clientX - rect.left) / zoom), y: Math.round((event.clientY - rect.top) / zoom) }
  }
  const onWorldPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (isCards) {
      if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return
      suppressClick.current = false
      const target = event.target as HTMLElement
      if (target.closest('textarea, input, .selection-toolbar')) return
      const cardId = target.closest<HTMLElement>('[data-idea-id]')?.dataset.ideaId
      const blank = target === worldRef.current || target === event.currentTarget
      const panBoard = tool === 'hand' || event.button === 1 || (tool === 'select' && blank)
      const idea = !panBoard && tool === 'select' && !locked ? ideas.find(item => item.id === cardId) : undefined
      const origin = idea ? notes.get(idea.id) : camera
      if ((!panBoard && !idea) || !origin) return
      if (blank) setSelectedId(null)
      gesture.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin, idea, moved: false }
      if (event.button === 1) event.preventDefault()
      return
    }
    if (tool === 'hand' && scrollRef.current) {
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* not supported */ }
      pan.current = { x: event.clientX, y: event.clientY, left: scrollRef.current.scrollLeft, top: scrollRef.current.scrollTop }
      return
    }
    if (event.target === event.currentTarget) setSelectedId(null)
  }
  const dropTarget = (x: number, y: number, movingId: string) => {
    const hit = document.elementFromPoint(x, y)
    if (!worldRef.current?.contains(hit)) return undefined
    const id = hit?.closest<HTMLElement>('[data-idea-id]')?.dataset.ideaId
    return id === movingId ? undefined : id
  }
  const onWorldPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = gesture.current
    if (active && active.pointer === event.pointerId) {
      const dx = event.clientX - active.start.x
      const dy = event.clientY - active.start.y
      if (!active.moved && Math.hypot(dx, dy) < 4) return
      if (!active.moved) {
        event.currentTarget.setPointerCapture(event.pointerId)
        active.moved = true
        setSelectedId(null)
      }
      if (active.idea) setDragged({ id: active.idea.id, x: active.origin.x + dx / zoom, y: active.origin.y + dy / zoom,
        swapId: dropTarget(event.clientX, event.clientY, active.idea.id) })
      else setCamera({ x: active.origin.x + dx, y: active.origin.y + dy })
      return
    }
    if (!pan.current || !scrollRef.current) return
    scrollRef.current.scrollTo({ left: pan.current.left - (event.clientX - pan.current.x), top: pan.current.top - (event.clientY - pan.current.y) })
  }
  const onWorldPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    pan.current = null
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    if (active.moved && !active.idea && event.type === 'pointerup') {
      setCamera({ x: active.origin.x + event.clientX - active.start.x, y: active.origin.y + event.clientY - active.start.y })
    } else if (active.moved && active.idea && event.type === 'pointerup' && !locked) {
      const swapId = dropTarget(event.clientX, event.clientY, active.idea.id)
      const changes: Record<string, SavedPosition> = {}
      const destination = swapId ? notes.get(swapId) : undefined
      const point = destination ?? {
        x: Math.round(active.origin.x + (event.clientX - active.start.x) / zoom),
        y: Math.round(active.origin.y + (event.clientY - active.start.y) / zoom),
      }
      for (const idea of ideas) {
        const key = positionKey(idea)
        const box = notes.get(idea.id)
        if (idea.id === active.idea.id) changes[key] = { x: point.x, y: point.y }
        else if (idea.id === swapId) changes[key] = { x: active.origin.x, y: active.origin.y }
        else if (box?.slot !== undefined) changes[key] = { slot: box.slot, columns }
      }
      props.onPlace(changes)
    }
    suppressClick.current = active.moved
    gesture.current = null
    setDragged(null)
  }

  // Drag a note onto a topic row (분류 보기).
  const rowAt = (y: number) => rows.rows.find((row) => y >= row.headY && y <= row.boxY + Math.max(row.boxH, 0) + 12)
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (isCards || locked) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (isCards || locked) return
    event.preventDefault()
    const ideaId = event.dataTransfer.getData('text/plain')
    const idea = ideas.find((item) => item.id === ideaId)
    const row = rowAt(localPoint(event).y)
    const target = row ? row.group?.id ?? null : undefined
    if (idea && target !== undefined && idea.groupId !== target) void props.onMove(idea, target)
  }

  // ---- note actions ----
  const activate = useCallback((idea: Idea) => {
    if (tool === 'hand' || locked) return
    if (tool === 'mark') { props.onFavorite(idea.id); return }
    setSelectedId((current) => current === idea.id ? null : idea.id)
  }, [locked, props, tool])
  const startEdit = (idea: Idea) => {
    setSelectedId(null)
    setEditing({ idea, text: idea.text })
  }
  useEffect(() => {
    if (editingId) quickRef.current?.focus({ preventScroll: true })
  }, [editingId])

  const dragStart = useCallback((event: DragEvent<HTMLDivElement>, idea: Idea) => {
    event.dataTransfer.setData('text/plain', idea.id)
    event.dataTransfer.effectAllowed = 'move'
    setSelectedId(null)
  }, [])

  const removeSelected = async (idea: Idea) => {
    if (!window.confirm('이 메모를 지울까요?')) return
    setSelectedId(null)
    await props.onDelete(idea)
  }

  const saveRename = async () => {
    if (!renaming) return
    const error = validateGroupName(renaming.name)
    if (error) { setRenaming({ ...renaming, error }); return }
    if (await props.onRenameGroup(renaming.id, renaming.name)) setRenaming(null)
  }

  // ---- selection toolbar ----
  const selected = selectedId ? ideas.find((idea) => idea.id === selectedId) : undefined
  let toolbar: ReactNode = null
  if (selected && !locked && !editingId) {
    const box = isCards ? notes.get(selected.id) : rowBoxes.get(selected.id)
    if (box) {
      let top = Math.round(WORLD_TOP + box.y * zoom + (isCards ? camera.y : 0)) - 52
      let left = Math.round(WORLD_LEFT + box.x * zoom + (isCards ? camera.x : 0))
      if (isCards && top < WORLD_TOP) {
        const right = left + NOTE_WIDTH * zoom + 8
        left = right + 160 <= viewport.width ? right : Math.max(8, left - 160)
        top = Math.max(WORLD_TOP, top + 52)
      } else if (!isCards && top < 60) {
        top = Math.round(WORLD_TOP + (box.y + box.h) * zoom) + 10
      }
      toolbar = (
        <div className="selection-toolbar" role="toolbar" aria-label="선택한 메모 도구" style={{ left, top }}>
          <button type="button" aria-pressed={selected.favorite} onClick={() => props.onFavorite(selected.id)}>
            {selected.favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'}
          </button>
          {isCards ? (
            <>
              <button type="button" onClick={() => startEdit(selected)}>편집</button>
              <button type="button" onClick={() => void removeSelected(selected)}>삭제</button>
            </>
          ) : (
            <>
              {groups.map((group) => (
                <button key={group.id} type="button" aria-pressed={selected.groupId === group.id} onClick={() => { setSelectedId(null); if (selected.groupId !== group.id) void props.onMove(selected, group.id) }}>
                  <span className="toolbar-dot" style={{ background: themeOf(group.id).accent }} />{group.name}
                </button>
              ))}
              <button type="button" aria-pressed={selected.groupId === null} onClick={() => { setSelectedId(null); if (selected.groupId !== null) void props.onMove(selected, null) }}>
                <span className="toolbar-dot" style={{ background: UNCLASSIFIED_THEME.accent }} />미분류
              </button>
              <button type="button" onClick={() => startEdit(selected)}>편집</button>
            </>
          )}
        </div>
      )
    }
  }

  const cursor = tool === 'hand' ? 'grab' : 'default'
  const last = props.lastQuickId ? notes.get(props.lastQuickId) : undefined
  const lastX = last ? WORLD_LEFT + camera.x + last.x * zoom : 0
  const lastY = last ? WORLD_TOP + camera.y + last.y * zoom : 0
  const composerRef = useRef<HTMLFormElement>(null)
  const [composerHeight, setComposerHeight] = useState(112)
  useImperativeHandle(ref, () => ({
    revealFavorite(id) {
      const box = notes.get(id)
      if (!box || locked) return
      setShownView('cards')
      setEditing(null)
      setSelectedId(id)
      setCamera({
        x: (viewport.width - NOTE_WIDTH * zoom) / 2 - WORLD_LEFT - box.x * zoom,
        y: (viewport.height - WORLD_TOP - composerHeight - box.h * zoom) / 2 - box.y * zoom,
      })
      requestAnimationFrame(() => {
        worldRef.current?.querySelector<HTMLButtonElement>(`[data-idea-id="${CSS.escape(id)}"] .note-text`)?.focus({ preventScroll: true })
      })
    },
  }))
  const composerVisible = isCards || Boolean(editing)
  useLayoutEffect(() => {
    const form = composerRef.current
    if (!form || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setComposerHeight(form.offsetHeight))
    observer.observe(form)
    return () => observer.disconnect()
  }, [composerVisible])
  const lastOutside = last && (lastX < 0 || lastY < WORLD_TOP || lastX + NOTE_WIDTH * zoom > viewport.width
    || lastY + last.h * zoom > viewport.height - composerHeight - 20)
  const submitQuick = () => {
    if (locked || !hasVisibleText(editing?.text ?? quickText)) return
    if (editing) {
      const text = editing.text.trim()
      if (text !== editing.idea.text) void props.onUpdate(editing.idea, text)
      setEditing(null)
      return
    }
    props.onCreate(quickText.trim())
    setQuickText('')
    quickRef.current?.focus({ preventScroll: true })
  }

  return (
    <>
    <div className={isCards ? 'canvas-scroll free-board' : 'canvas-scroll'} ref={scrollRef}
      onKeyDown={event => {
        if (event.key !== 'Delete' || event.repeat || isComposing(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !selected || locked || editingId) return
        const target = event.target as HTMLElement
        const focusedId = target.closest<HTMLElement>('[data-idea-id]')?.dataset.ideaId
        if (focusedId !== selected.id && !target.closest('.selection-toolbar')) return
        event.preventDefault()
        void removeSelected(selected)
      }}>
      <div className="canvas-stage" style={isCards ? { width: '100%', height: '100%', cursor, backgroundPosition: `${camera.x}px ${camera.y}px` } : { width: Math.round(WORLD_WIDTH * zoom) + 48, height: Math.round(worldHeight * zoom) + WORLD_TOP + 90 }}
        onPointerDown={isCards ? onWorldPointerDown : undefined} onPointerMove={isCards ? onWorldPointerMove : undefined}
        onPointerUp={isCards ? onWorldPointerUp : undefined} onPointerCancel={isCards ? onWorldPointerUp : undefined}
        onClickCapture={event => { if (suppressClick.current) { event.stopPropagation(); suppressClick.current = false } }}
        onWheel={isCards ? event => { if (!event.ctrlKey && !(event.target as HTMLElement).closest('textarea')) setCamera(current => ({ x: current.x - event.deltaX, y: current.y - event.deltaY })) } : undefined}>
        <div
          ref={worldRef}
          className={`canvas-world ${isCards ? 'cards' : 'groups'}`}
          aria-label={isCards ? '메모 캔버스' : '주제별 분류'}
          role="region"
          style={{ left: WORLD_LEFT + (isCards ? camera.x : 0), top: WORLD_TOP + (isCards ? camera.y : 0), width: WORLD_WIDTH, height: worldHeight, transform: `scale(${zoom})`, cursor, touchAction: tool === 'hand' ? 'none' : 'auto' }}
          onPointerDown={isCards ? undefined : onWorldPointerDown}
          onPointerMove={isCards ? undefined : onWorldPointerMove}
          onPointerUp={isCards ? undefined : onWorldPointerUp}
          onPointerCancel={isCards ? undefined : onWorldPointerUp}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          {rows.rows.map((row) => (
            <div key={`box-${row.key}`} className="topic-box" aria-hidden="true" style={{ top: row.boxY, height: row.boxH, borderColor: row.theme.border, background: row.theme.tint, opacity: !isCards && row.boxH > 0 ? 1 : 0 }}>
              {!isCards && row.ideas.length === 0 && row.boxH > 0 ? <span className="topic-empty">메모를 이곳으로 끌어오거나, 메모를 누른 뒤 이 주제를 고르세요</span> : null}
            </div>
          ))}

          {classified || !isCards ? rows.rows.map((row) => {
            const name = row.group?.name ?? '미분류'
            const open = !collapsed[row.key]
            return (
              <div key={`head-${row.key}`} className="topic-head" style={{ top: row.headY, opacity: isCards ? 0 : 1, pointerEvents: isCards ? 'none' : 'auto' }}>
                {renaming && row.group && renaming.id === row.group.id ? (
                  <form className="topic-rename" onSubmit={(event) => { event.preventDefault(); void saveRename() }}>
                    <span className="topic-swatch" style={{ background: row.theme.accent }} />
                    <label className="sr-only" htmlFor={`group-name-${row.group.id}`}>주제 이름</label>
                    <input id={`group-name-${row.group.id}`} value={renaming.name} maxLength={MAX_GROUP_NAME_LENGTH} disabled={locked} autoFocus
                      onChange={(event) => setRenaming({ ...renaming, name: event.target.value, error: '' })}
                      onKeyDown={(event) => { if (event.key === 'Escape') setRenaming(null) }} />
                    <button className="button primary compact" type="submit" disabled={locked}>저장</button>
                    <button className="button ghost compact" type="button" onClick={() => setRenaming(null)}>취소</button>
                    {renaming.error ? <span className="field-error" role="alert">{renaming.error}</span> : null}
                  </form>
                ) : (
                  <>
                    <button type="button" className="topic-toggle" aria-expanded={open} aria-label={`${name} ${open ? '접기' : '펼치기'}`} tabIndex={isCards ? -1 : 0} onClick={() => setCollapsed((current) => ({ ...current, [row.key]: !current[row.key] }))}>
                      <ChevronIcon rotate={open ? 90 : 0} />
                      <span className="topic-swatch" style={{ background: row.theme.accent }} />
                      <h2>{props.groupHits?.has(row.key) ? <mark>{name}</mark> : name}</h2>
                      <span className="topic-count">{row.ideas.length}</span>
                    </button>
                    {row.group ? <button type="button" className="icon-button plain topic-edit" aria-label={`${name} 이름 고치기`} tabIndex={isCards ? -1 : 0} disabled={locked} onClick={() => setRenaming({ id: row.group!.id, name: row.group!.name, error: '' })}><PencilIcon /></button> : null}
                    {!isCards && row.group && <button type="button" className="button ghost compact" disabled={locked} onClick={() => props.onDeleteGroup(row.key, name)}>그룹 삭제</button>}
                  </>
                )}
              </div>
            )
          }) : null}

          {!isCards && !locked ? (
            <div className="topic-add" style={{ top: rows.bottom }}><AddGroupForm onAdd={onAddGroup} /></div>
          ) : null}

          {ideas.map((idea) => {
            const placed = notes.get(idea.id)
            const card = placed && dragged?.id === idea.id ? { ...placed, ...dragged } : placed
            const row = rowBoxes.get(idea.id)
            const box: NoteBox | undefined = isCards ? card && { x: card.x, y: card.y, w: NOTE_WIDTH, h: card.h } : row
            if (!box) return null
            const theme = themeOf(idea.groupId)
            const paper = classified && idea.groupId ? theme.paper : !isCards && !idea.groupId ? UNCLASSIFIED_THEME.paper : YELLOW_PAPER
            return (
              <StickyNote
                key={idea.id}
                idea={idea}
                box={box}
                variant={isCards ? 'card' : 'row'}
                paper={paper}
                rotate={tilt(idea.id) * (isCards ? 1 : 0.6)}
                selected={selectedId === idea.id}
                moving={isCards && dragged?.id === idea.id}
                swapTarget={isCards && dragged?.swapId === idea.id}
                highlighted={Boolean(hits?.has(idea.id))}
                dimmed={Boolean(hits && !hits.has(idea.id))}
                locked={locked}
                draggable={!isCards}
                onActivate={activate}
                onDragStart={dragStart}
              />
            )
          })}

        </div>
        {toolbar}
      </div>
    </div>
      {composerVisible ? (
        <form ref={composerRef} className="quick-memo" onSubmit={event => { event.preventDefault(); submitQuick() }}>
          {!editing && lastOutside && <button className="quick-locate" type="button" onClick={() => {
            setCamera({ x: (viewport.width - NOTE_WIDTH * zoom) / 2 - WORLD_LEFT - last.x * zoom,
              y: (viewport.height - last.h * zoom) / 2 - WORLD_TOP - last.y * zoom })
          }}>방금 쓴 메모 보기</button>}
          <textarea id="quick-memo-text" ref={quickRef} rows={1} autoFocus={ideas.length === 0}
            value={editing?.text ?? quickText} disabled={locked} maxLength={MAX_IDEA_LENGTH} placeholder="생각을 적어 보세요…" aria-describedby="quick-memo-help"
            onChange={event => editing ? setEditing({ ...editing, text: event.target.value }) : setQuickText(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && !isComposing(event)) setEditing(null)
              if (event.key === 'Enter' && !event.shiftKey && !isComposing(event)) {
                event.preventDefault()
                submitQuick()
              }
            }} />
          <div className="composer-actions">
            <label htmlFor="quick-memo-text"><PencilIcon />{editing ? '메모 고치기' : '빠른 메모'}</label>
            <span className="composer-help" id="quick-memo-help"><kbd>Shift</kbd> + <kbd>Enter</kbd> 줄바꿈</span>
            {editing && <button className="button ghost compact" type="button" onClick={() => setEditing(null)}>취소</button>}
            <button className="quick-send" type="submit" aria-label={editing ? "수정 저장" : "메모 추가"} title={editing ? "수정 저장 (Enter)" : "메모 추가 (Enter)"} disabled={locked || !hasVisibleText(editing?.text ?? quickText)}>
              {editing ? '저장' : '추가'} <span aria-hidden="true">↑</span>
            </button>
          </div>
        </form>
      ) : null}
    </>
  )
}
