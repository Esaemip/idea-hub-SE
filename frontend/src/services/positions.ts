import type { Point, SavedPosition } from '../domain/layout'

/**
 * Where each sticky note sits on the canvas. The current API has no x/y fields,
 * so positions are kept in this browser only (see README, 시안 중 미연결 기능).
 */
const PREFIX = 'idea-hub.positions.v1.'

const isPoint = (value: unknown): value is Point => Boolean(value)
  && typeof (value as Point).x === 'number' && Number.isFinite((value as Point).x)
  && typeof (value as Point).y === 'number' && Number.isFinite((value as Point).y)

const isSavedPosition = (value: unknown): value is SavedPosition => {
  if (isPoint(value)) return true
  if (!value || typeof value !== 'object' || !('slot' in value) || !('columns' in value)) return false
  return typeof value.slot === 'number' && Number.isSafeInteger(value.slot) && value.slot >= 0
    && typeof value.columns === 'number' && Number.isSafeInteger(value.columns) && value.columns > 0
}

export const loadPositions = (boardKey: string): Record<string, SavedPosition> => {
  try {
    const raw = localStorage.getItem(PREFIX + boardKey)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, SavedPosition] => isSavedPosition(entry[1])))
  } catch {
    return {}
  }
}

export const savePositions = (boardKey: string, positions: Record<string, SavedPosition>): void => {
  try {
    localStorage.setItem(PREFIX + boardKey, JSON.stringify(positions))
  } catch {
    // Positions are a convenience; the memo itself is already saved.
  }
}
