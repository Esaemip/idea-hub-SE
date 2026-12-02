import { memo, type CSSProperties, type DragEvent } from 'react'
import type { Idea } from '../types'
import { StarIcon } from './Icons'

export interface NoteBox { x: number; y: number; w: number; h: number; hidden?: boolean }

interface StickyNoteProps {
  idea: Idea
  box: NoteBox
  variant: 'card' | 'row'
  paper: string
  rotate: number
  selected: boolean
  moving: boolean
  swapTarget: boolean
  highlighted: boolean
  dimmed: boolean
  pinned: boolean
  locked: boolean
  draggable: boolean
  onActivate: (idea: Idea) => void
  onDragStart?: (event: DragEvent<HTMLDivElement>, idea: Idea) => void
}

const STICK = '0 1px 1px rgba(60,48,10,0.10), 0 14px 20px -12px rgba(60,48,10,0.50)'
const SELECTED = '0 0 0 2px #0D99FF, 0 10px 24px rgba(13,153,255,0.18)'

export const StickyNote = memo(function StickyNote(props: StickyNoteProps) {
  const { idea, box, variant, paper, rotate, selected, highlighted, dimmed, pinned, locked, draggable } = props
  let shadow = STICK
  if (highlighted) shadow = '0 0 0 4px rgba(13,153,255,0.35)'
  if (selected) shadow = SELECTED
  const style: CSSProperties = {
    left: box.x, top: box.y, width: box.w,
    height: variant === 'card' && selected ? 'auto' : box.h,
    minHeight: variant === 'card' ? box.h : undefined,
    background: paper,
    boxShadow: shadow,
    opacity: box.hidden ? 0 : dimmed ? 0.22 : props.moving ? 0.72 : 1,
    pointerEvents: box.hidden || props.moving ? 'none' : 'auto',
    transform: `rotate(${selected ? 0 : rotate}deg)`,
    zIndex: props.moving ? 5 : selected ? 4 : 2,
  }

  return (
    <div
      className={`sticky-note ${variant}${props.swapTarget ? ' swap-target' : ''}`}
      style={style}
      data-idea-id={idea.id}
      draggable={draggable && !locked}
      onDragStart={(event) => props.onDragStart?.(event, idea)}
    >
      <span className="note-glue" aria-hidden="true" />
      {idea.favorite ? <span className="note-star" title="표시한 메모"><StarIcon size={18} filled /></span> : null}
        <button
          type="button"
          className="note-text"
          aria-pressed={selected}
          aria-label={idea.text}
          disabled={box.hidden}
          onClick={() => props.onActivate(idea)}
        >
          <span className="note-body">{idea.text}</span>
          {pinned ? <span className="note-badge" title="직접 옮긴 메모는 다시 분류해도 그대로 있어요">고정</span> : null}
        </button>
    </div>
  )
})
