import { useEffect, useRef, useState } from 'react'
import { hasVisibleText } from '../domain/board'
import { BoardSearch } from './BoardSearch'
import type { Board, Idea } from '../types'
import { LogoMark, NoteIcon, PanelIcon, PlusIcon, StarIcon, StackIcon } from './Icons'

interface SidebarProps {
  profileName?: string
  onLogout?: () => void
  previousBoards: Board[]
  onCreate: (title: string) => Promise<void>
  onSwitch: (id: string) => void
  navigationError: string
  boardTitle: string
  ideaCount: number
  syncing: boolean
  pendingMessage: string | null
  locked: boolean
  onHide: () => void
  favorites: Idea[]
  onOpenFavorite: (id: string) => void
  onOpenBulk: () => void
  onManageMemos: () => void
  onDeleteBoard?: () => void
}

function PendingStatus({ message }: { message: string }) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 800)
    return () => window.clearTimeout(timer)
  }, [])
  return visible ? <span className="sidebar-pending" role="status">{message}</span> : null
}

export function Sidebar({ profileName, onLogout, previousBoards, onCreate, onSwitch, navigationError, boardTitle, ideaCount, syncing, pendingMessage, locked, onHide, favorites, onOpenFavorite, onOpenBulk, onManageMemos, onDeleteBoard }: SidebarProps) {
  const [query, setQuery] = useState('')
  const [favoritesOpen, setFavoritesOpen] = useState(false)
  const search = query.trim().toLocaleLowerCase('ko-KR')
  const matches = (name: string) => name.toLocaleLowerCase('ko-KR').includes(search)
  const matchedBoards = previousBoards.filter(item => matches(item.title))
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const inFlight = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const busy = locked || syncing || creating
  const cancel = () => {
    setEditing(false)
    trigger.current?.focus()
  }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || inFlight.current) return
    if (!hasVisibleText(title)) { setError('보드 이름을 입력해 주세요.'); return }
    inFlight.current = true
    setCreating(true)
    try {
      await onCreate(title.trim())
    } catch (failure) {
      setError(failure instanceof Error && failure.name !== 'QuotaExceededError' ? failure.message : '보드를 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.')
    } finally {
      inFlight.current = false
      setCreating(false)
    }
  }
  return (
    <aside className="sidebar" aria-label="메뉴">
      <div className="sidebar-brand">
        <a href="/" className="brand-home" aria-label="Idea Hub 홈"><LogoMark /><span>Idea Hub</span></a>
        <button className="icon-button plain" type="button" aria-label="메뉴 숨기기" disabled={creating} onClick={onHide}><PanelIcon /></button>
      </div>
      <nav className="sidebar-nav" aria-label="보드 메뉴">
        <button type="button" className="sidebar-link strong" ref={trigger} disabled={busy} aria-expanded={editing} onClick={() => {
          setTitle(''); setError(''); setEditing(true)
        }}><PlusIcon />새로운 메모 보드 만들기</button>
        {editing && <form className="board-create" aria-label="새 보드" onSubmit={submit}>
          <label htmlFor="board-title">보드 이름</label>
          <input id="board-title" autoFocus value={title} disabled={creating} onChange={event => { setTitle(event.target.value); setError('') }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) {
                if (event.key === 'Enter') event.preventDefault()
              } else if (event.key === 'Escape') cancel()
            }} />
          {error && <span className="field-error" role="alert">{error}</span>}
          <div><button className="button secondary compact" type="button" disabled={creating} onClick={cancel}>취소</button>
            <button className="button primary compact" type="submit" disabled={busy}>{creating ? '만드는 중…' : '만들기'}</button></div>
        </form>}
        {onLogout && <a className="sidebar-link" href="#boards">내 보드</a>}
        {onLogout && <a className="sidebar-link" href="#account">계정 설정</a>}
        <button type="button" className="sidebar-link" aria-expanded={favoritesOpen} onClick={() => setFavoritesOpen(!favoritesOpen)}>
          <StarIcon />즐겨찾기 <small>{favorites.length}</small>
        </button>
        {favoritesOpen && <div className="sidebar-results" role="group" aria-label="즐겨찾는 메모">
          {favorites.length ? favorites.map(idea => <button key={idea.id} type="button" className="sidebar-link" title={idea.text}
            disabled={busy} onClick={() => onOpenFavorite(idea.id)}>{idea.text}</button>) : <span>즐겨찾는 메모가 없어요.</span>}
        </div>}
        <button type="button" className="sidebar-link" disabled={locked} onClick={onOpenBulk}><StackIcon />여러 개 입력</button>
        <button type="button" className="sidebar-link" disabled={busy || !ideaCount} onClick={onManageMemos}>메모 삭제 관리</button>
        {onDeleteBoard && <button type="button" className="sidebar-link" disabled={busy} onClick={onDeleteBoard}>현재 보드 삭제</button>}
      </nav>
      <div className="sidebar-recent">
        <BoardSearch value={query} onChange={setQuery} />
        <span className="sidebar-caption">{search ? '검색 결과' : '최근 항목'}</span>
        {matches(boardTitle) && <span className="sidebar-current" aria-current="page" title={boardTitle}><NoteIcon /><span>{boardTitle}</span><small aria-label={`메모 ${ideaCount}개`}>{ideaCount}</small></span>}
        {matchedBoards.map(item => <button key={item.id} type="button" className="sidebar-link board-entry" disabled={busy} onClick={() => onSwitch(item.id)}>
          <span>{item.title}</span><small>{item.ideas.length}</small>
        </button>)}
        {!matches(boardTitle) && !matchedBoards.length && <span className="sidebar-caption">일치하는 보드가 없어요.</span>}
        {navigationError && <span className="field-error" role="alert">{navigationError}</span>}
      </div>
      <span className="sidebar-spacer" />
      {pendingMessage && <PendingStatus message={pendingMessage} />}
      {profileName && <span className="profile-name">{profileName}</span>}
      {onLogout && <button className="sidebar-link" disabled={busy} onClick={onLogout}>로그아웃</button>}
    </aside>
  )
}
