import { useCallback, useEffect, useRef, useState } from 'react'
import App from '../App'
import { scope } from '../hooks/useIdeaBoard'
import { ApiError } from '../services/api'
import { apiBase, accountRequest, messageFor, type Workspace } from '../services/accounts'
import { AuthForm } from './AuthForm'
import { WorkspacePages } from './WorkspacePages'

const LOGOUT_KEY = 'idea-hub.session.logout'

export default function AccountGate() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [loading, setLoading] = useState(Boolean(apiBase))
  const [route, setRoute] = useState(location.hash)
  const [error, setError] = useState('')
  const sessionVersion = useRef(0)
  const invalidateSessionReads = useCallback(() => { sessionVersion.current += 1 }, [])
  const refresh = useCallback(async () => {
    const version = ++sessionVersion.current
    try {
      const result = await accountRequest<Workspace>('/auth/session')
      if (version === sessionVersion.current) { setWorkspace(result); setError('') }
    } catch (failure) {
      if (version !== sessionVersion.current) return
      if (failure instanceof ApiError && failure.status === 401) setWorkspace(null)
      else { setError(messageFor(failure)); throw failure }
    } finally {
      if (version === sessionVersion.current) setLoading(false)
    }
  }, [])
  const clearSession = useCallback(() => {
    invalidateSessionReads()
    history.replaceState(null, '', location.pathname + location.search)
    setRoute(''); setError(''); setWorkspace(null); setLoading(false)
  }, [invalidateSessionReads])
  useEffect(() => {
    if (!apiBase) return
    const load = () => { void refresh().catch(() => { /* refresh displays the error */ }) }
    const navigate = () => { setRoute(location.hash); load() }
    const expired = () => {
      invalidateSessionReads()
      setWorkspace(null); setLoading(false); setError('로그인 시간이 지났어요. 다시 로그인해 주세요.')
    }
    const signedOutElsewhere = (event: StorageEvent) => { if (event.key === LOGOUT_KEY) clearSession() }
    const restored = (event: PageTransitionEvent) => { if (event.persisted) { setLoading(true); load() } }
    load()
    window.addEventListener('hashchange', navigate)
    window.addEventListener('session-expired', expired)
    window.addEventListener('storage', signedOutElsewhere)
    window.addEventListener('pageshow', restored)
    return () => {
      invalidateSessionReads()
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('session-expired', expired)
      window.removeEventListener('storage', signedOutElsewhere)
      window.removeEventListener('pageshow', restored)
    }
  }, [clearSession, invalidateSessionReads, refresh])
  if (!apiBase) return <App />
  if (loading) return <main className="account-loading" role="status">보드를 여는 중…</main>
  if (!workspace) return <AuthForm key={error} initialError={error} onLogin={result=>{
    invalidateSessionReads(); setError(''); setWorkspace(result)
  }}/>
  const logout = async () => {
    await accountRequest('/auth/logout', 'POST')
    clearSession()
    try { localStorage.setItem(LOGOUT_KEY, String(Date.now())) } catch { /* The server has revoked the session. */ }
  }
  const openBoard = (id: number) => { location.hash='board/'+id }
  const selected = /^#board\/(\d+)$/.exec(route)
  const owned = selected && workspace.boards.find(board=>board.id===Number(selected[1]))
  const alert = error && <div className="account-error" role="alert">{error} <button onClick={()=>void refresh().then(()=>setError('')).catch(f=>setError(messageFor(f)))}>다시 시도</button></div>
  if (owned) {
    const boards = workspace.boards.map(board => ({
      id: 'server-board-' + board.id, serverId: board.id, title: board.title, updatedAt: board.updated_at, ideas: [], groups: [],
    }))
    return <>{alert}<App key={workspace.user.id+'-'+owned.id} initialId={owned.id} profileName={workspace.user.name} scope={scope + '/account/' + workspace.user.id} ownedBoards={boards}
      onLogout={()=>void logout().catch(f=>setError(messageFor(f)))} /></>
  }
  return <>{alert}<WorkspacePages key={route} workspace={workspace} settings={route==='#account'} refresh={refresh} openBoard={openBoard} logout={logout}/></>
}
