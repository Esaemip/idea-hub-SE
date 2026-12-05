import { createStarterBoard } from '../domain/board'
import type { Board } from '../types'

const STORAGE_KEY = 'idea-hub.board.v1'

const isBoard = (value: unknown): value is Board => {
  if (!value || typeof value !== 'object') return false
  const board = value as Partial<Board>
  if (typeof board.id !== 'string'
    || typeof board.title !== 'string'
    || typeof board.updatedAt !== 'string'
    || (board.serverId !== undefined && typeof board.serverId !== 'number')
    || !Array.isArray(board.ideas)
    || !Array.isArray(board.groups)) return false
  return board.ideas.every((idea) => idea
    && typeof idea.id === 'string'
    && typeof idea.text === 'string'
    && (idea.groupId === null || typeof idea.groupId === 'string')
    && typeof idea.favorite === 'boolean'
    && typeof idea.assignmentIsManual === 'boolean'
    && typeof idea.createdAt === 'string'
    && typeof idea.updatedAt === 'string'
    && (idea.serverId === undefined || typeof idea.serverId === 'number'))
    && board.groups.every((group) => group
      && typeof group.id === 'string'
      && typeof group.name === 'string'
      && typeof group.nameIsManual === 'boolean'
      && typeof group.color === 'string'
      && (group.serverId === undefined || typeof group.serverId === 'number'))
}

const prefix = (scope: string) => `idea-hub.boards.v2.${encodeURIComponent(scope)}.`

function readBoard(key: string): Board | null {
  try {
    const board: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return isBoard(board) ? board : null
  } catch {
    return null
  }
}

export const boardScope = (apiUrl?: string) => apiUrl ? `api:${apiUrl.replace(/\/$/, '')}` : 'local'

export function readSavedBoard(id: string, scope: string): Board | null {
  const board = readBoard(prefix(scope) + id)
  if (board?.id === id) return board
  if (scope.includes("/account/")) return null
  const legacy = readBoard(STORAGE_KEY)
  return legacy?.id === id && (legacy.serverId === undefined) === (scope === 'local') ? legacy : null
}

export const loadBoard = (): Board => readSavedBoard('local-board', 'local') ?? createStarterBoard()

export function saveBoard(board: Board, scope = 'local'): void {
  localStorage.setItem(prefix(scope) + board.id, JSON.stringify(board))
}

export function loadServerBoardCache(serverId: number, scope = boardScope(import.meta.env.VITE_API_BASE_URL)): Board {
  const id = `server-board-${serverId}`
  return readSavedBoard(id, scope) ?? { id, serverId, title: '아이디어 보드', groups: [], ideas: [], updatedAt: new Date(0).toISOString() }
}

export function loadSelectedBoard(scope: string, defaultServerId?: number): Board {
  try {
    const id = localStorage.getItem(prefix(scope) + 'selected')
    const saved = id && readSavedBoard(id, scope)
    if (saved) return saved
  } catch { /* Browser storage can be unavailable. */ }
  return defaultServerId ? loadServerBoardCache(defaultServerId, scope) : loadBoard()
}

export function selectBoard(board: Board, scope: string): void {
  saveBoard(board, scope)
  localStorage.setItem(prefix(scope) + 'selected', board.id)
}

export function recentBoards(scope: string): Board[] {
  const start = prefix(scope)
  try {
    return Object.keys(localStorage)
      .filter(key => key.startsWith(start) && key !== start + 'selected')
      .map(readBoard)
      .filter((board): board is Board => board !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  } catch {
    return []
  }
}
