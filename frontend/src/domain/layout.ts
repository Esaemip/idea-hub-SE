import type { Idea } from '../types'

/** Canvas sizes follow docs/design/board-ui (Memo board). All values are world pixels before zoom. */
export const WORLD_WIDTH = 1360
export const NOTE_WIDTH = 200
const CARD_GAP = 12
const GRID_LEFT = 48

export function columnsForWidth(width: number, zoom: number) {
  return Math.max(1, Math.floor((width / zoom - GRID_LEFT + CARD_GAP) / (NOTE_WIDTH + CARD_GAP)))
}
export const ROW_NOTE_WIDTH = 190
export const ROW_NOTE_HEIGHT = 162
export const ZOOM_STEPS = [0.5, 0.6, 0.7, 0.85, 1, 1.25] as const
export const DEFAULT_ZOOM_INDEX = 2

export interface Point { x: number; y: number }
export type SavedPosition = Point | { slot: number; columns: number }

export const YELLOW_PAPER = '#FFEF96'

export interface TopicTheme {
  /** Accent used for the row marker and toolbar dot. */
  accent: string
  /** Row box border. */
  border: string
  /** Row box background. */
  tint: string
  /** Sticky-note paper after classification. */
  paper: string
}

const TOPIC_THEMES: TopicTheme[] = [
  { accent: '#2F6FEB', border: '#DCE7FD', tint: '#F3F7FE', paper: '#D6E5FF' },
  { accent: '#E8620F', border: '#FCE3D2', tint: '#FEF6F0', paper: '#FFDFC6' },
  { accent: '#8B3FD9', border: '#ECE0FA', tint: '#F8F3FE', paper: '#EADCFF' },
  { accent: '#0E9468', border: '#D3F0E3', tint: '#F1FAF6', paper: '#CDEFDD' },
  { accent: '#D6336C', border: '#FADBE6', tint: '#FEF4F7', paper: '#FFD8E5' },
  { accent: '#0B8A9C', border: '#CFEEF2', tint: '#F0FAFB', paper: '#C9EEF3' },
  { accent: '#9A6700', border: '#F4E3BC', tint: '#FDF8EC', paper: '#F6E7C1' },
]

export const UNCLASSIFIED_THEME: TopicTheme = { accent: '#8A8D97', border: '#E7E8EC', tint: '#F6F6F8', paper: '#E9E9EC' }

export const topicTheme = (index: number): TopicTheme => TOPIC_THEMES[index % TOPIC_THEMES.length]

export interface PlacedNote extends Point { h: number; slot?: number }

/** Clamp a point so a note stays inside the canvas width. */
export const clampToWorld = (point: Point): Point => ({
  x: Math.round(Math.min(Math.max(point.x, 8), WORLD_WIDTH - NOTE_WIDTH - 8)),
  y: Math.round(Math.max(point.y, 8)),
})

/** Small, stable tilt so pasted notes look hand-placed. */
export const tilt = (id: string): number => {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 997
  return ((hash % 31) - 15) / 10
}

/** Key used to remember a note position before and after the server assigns an id. */
export const positionKey = (idea: Pick<Idea, 'id' | 'serverId'>): string => idea.serverId !== undefined ? `s${idea.serverId}` : idea.id

const byCreation = (ideas: Idea[]): Idea[] => ideas
  .map((idea, index) => ({ idea, index }))
  .sort((a, b) => Date.parse(a.idea.createdAt) - Date.parse(b.idea.createdAt) || b.index - a.index)
  .map((entry) => entry.idea)

/**
 * Keep manual placements and arrange other notes in reading order. Each row
 * reserves a square for each card so opening a long memo does not move its neighbors.
 */
export const layoutNotes = (ideas: Idea[], saved: Record<string, SavedPosition>, columns: number): Map<string, PlacedNote> => {
  const result = new Map<string, PlacedNote>()
  const manual: Point[] = []
  const used = new Set<number>()
  const ordered = byCreation(ideas)
  const atSlot = (slot: number) => ({
    x: GRID_LEFT + slot % columns * (NOTE_WIDTH + CARD_GAP),
    y: 40 + Math.floor(slot / columns) * (NOTE_WIDTH + CARD_GAP),
    h: NOTE_WIDTH, slot,
  })
  const overlapsManual = (point: Point) => manual.some(note =>
    Math.abs(note.x - point.x) < NOTE_WIDTH + 8 && Math.abs(note.y - point.y) < NOTE_WIDTH + 8)
  for (const idea of ordered) {
    const point = saved[positionKey(idea)] ?? saved[idea.id]
    if (point && 'x' in point) {
      manual.push(point)
      result.set(idea.id, { ...point, h: NOTE_WIDTH })
    }
  }
  // Preserve occupied slots during a drop. If the width changes, reflow grid
  // cards and route around free-positioned cards at their world coordinates.
  for (const idea of ordered) {
    const savedSlot = saved[positionKey(idea)] ?? saved[idea.id]
    if (!savedSlot || !('slot' in savedSlot) || used.has(savedSlot.slot)) continue
    const box = atSlot(savedSlot.slot)
    if (savedSlot.columns !== columns && overlapsManual(box)) continue
    used.add(savedSlot.slot)
    result.set(idea.id, box)
  }
  let slot = 0
  for (const idea of ordered) {
    if (result.has(idea.id)) continue
    while (used.has(slot) || overlapsManual(atSlot(slot))) slot++
    result.set(idea.id, atSlot(slot++))
  }
  return result
}

export const canvasHeight = (notes: Iterable<PlacedNote>): number => {
  let bottom = 0
  for (const note of notes) bottom = Math.max(bottom, note.y + note.h)
  return Math.max(780, bottom + 200)
}

/** Re-key positions saved under a local id once the server id is known. Returns the same object when nothing moves. */
export const movePositionsToServerIds = (positions: Record<string, SavedPosition>, ideas: Idea[]): Record<string, SavedPosition> => {
  let next = positions
  for (const idea of ideas) {
    const key = positionKey(idea)
    if (key === idea.id || !positions[idea.id]) continue
    if (next === positions) next = { ...positions }
    if (!next[key]) next[key] = positions[idea.id]
    delete next[idea.id]
  }
  return next
}
