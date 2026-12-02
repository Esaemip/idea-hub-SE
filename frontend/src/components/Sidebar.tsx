import { useRef, useState } from 'react'
import { hasVisibleText } from '../domain/board'
import type { Board, SyncState } from '../types'
import { LogoMark, NoteIcon, PanelIcon, PlusIcon, SearchIcon, StackIcon } from './Icons'

interface SidebarProps {
  onLogout?: () => void
  previousBoards: Board[]
  onCreate: (title: string) => Promise<void>
  onSwitch: (id: string) => void
  navigationError: string
  boardTitle: string
  ideaCount: number
  syncState: SyncState
  syncMessage: string
  remoteEnabled: boolean
  locked: boolean
  onHide: () => void
  onOpenSearch: () => void
  onOpenBulk: () => void
  onReload: () => void
}

const syncLabels: Record<SyncState, string> = { local: '이 브라우저에 저장', syncing: '저장하는 중', synced: '서버에 저장됨', error: '저장 문제 있음' }

export function Sidebar({ onLogout, previousBoards, onCreate, onSwitch, navigationError, boardTitle, ideaCount, syncState, syncMessage, remoteEnabled, locked, onHide, onOpenSearch, onOpenBulk, onReload }: SidebarProps) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const inFlight = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const busy = locked || syncState === 'syncing' || creating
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
        <LogoMark />
        <span>Idea Hub</span>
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
        <button type="button" className="sidebar-link" onClick={onOpenSearch}><SearchIcon />검색</button>
        <button type="button" className="sidebar-link" disabled={locked} onClick={onOpenBulk}><StackIcon />여러 개 입력</button>
      </nav>
      <div className="sidebar-recent">
        <span className="sidebar-caption">최근 항목</span>
        <span className="sidebar-current" aria-current="page" title={boardTitle}><NoteIcon /><span>{boardTitle}</span><small aria-label={`메모 ${ideaCount}개`}>{ideaCount}</small></span>
        {previousBoards.map(item => <button key={item.id} type="button" className="sidebar-link board-entry" disabled={busy} onClick={() => onSwitch(item.id)}>
          <span>{item.title}</span><small>{item.ideas.length}</small>
        </button>)}
        {navigationError && <span className="field-error" role="alert">{navigationError}</span>}
      </div>
      <span className="sidebar-spacer" />
      {onLogout && <button className="sidebar-link" disabled={busy} onClick={onLogout}>로그아웃</button>}
      <div className="sidebar-sync">
        <span className={`sync-chip sync-${syncState}`} role="status" aria-busy={syncState === 'syncing'} title={syncMessage}><span className="sync-dot" aria-hidden="true" />{syncLabels[syncState]}</span>
        {remoteEnabled ? <button className="button secondary compact" type="button" disabled={syncState === 'syncing' || locked} onClick={onReload}>서버에서 새로고침</button> : null}
      </div>
    </aside>
  )
}
