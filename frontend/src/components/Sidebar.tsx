import type { SyncState } from '../types'
import { LogoMark, NoteIcon, PanelIcon, SearchIcon, StackIcon } from './Icons'

interface SidebarProps {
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

export function Sidebar({ boardTitle, ideaCount, syncState, syncMessage, remoteEnabled, locked, onHide, onOpenSearch, onOpenBulk, onReload }: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="메뉴">
      <div className="sidebar-brand">
        <LogoMark />
        <span>Idea Hub</span>
        <button className="icon-button plain" type="button" aria-label="메뉴 숨기기" onClick={onHide}><PanelIcon /></button>
      </div>
      <nav className="sidebar-nav" aria-label="보드 메뉴">
        <button type="button" className="sidebar-link" onClick={onOpenSearch}><SearchIcon />검색</button>
        <button type="button" className="sidebar-link" disabled={locked} onClick={onOpenBulk}><StackIcon />여러 개 입력</button>
      </nav>
      <div className="sidebar-recent">
        <span className="sidebar-caption">현재 보드</span>
        <span className="sidebar-current" aria-current="page" title={boardTitle}><NoteIcon /><span>{boardTitle}</span><small aria-label={`메모 ${ideaCount}개`}>{ideaCount}</small></span>
      </div>
      <span className="sidebar-spacer" />
      <div className="sidebar-sync">
        <span className={`sync-chip sync-${syncState}`} role="status" aria-busy={syncState === 'syncing'} title={syncMessage}><span className="sync-dot" aria-hidden="true" />{syncLabels[syncState]}</span>
        {remoteEnabled ? <button className="button secondary compact" type="button" disabled={syncState === 'syncing' || locked} onClick={onReload}>서버에서 새로고침</button> : null}
      </div>
    </aside>
  )
}
