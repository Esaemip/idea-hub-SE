import { useCallback, useEffect, useState } from 'react'
import App from '../App'
import { scope } from '../hooks/useIdeaBoard'
import { ApiError } from '../services/api'
import { apiBase, accountRequest, messageFor, type Workspace } from '../services/accounts'
import { AuthForm } from './AuthForm'
import { WorkspacePages } from './WorkspacePages'

export default function AccountGate() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [loading, setLoading] = useState(Boolean(apiBase))
  const [route, setRoute] = useState(location.hash)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => { setWorkspace(await accountRequest<Workspace>('/auth/session')) }, [])
  useEffect(() => {
    if (!apiBase) return
    let active = true
    let version = 0
    async function load() {
      const current = ++version
      try {
        const result=await accountRequest<Workspace>('/auth/session')
        if(active && current === version){setWorkspace(result);setError('')}
      } catch(failure) {
        if(active && current === version) {
          if(failure instanceof ApiError && failure.status===401)setWorkspace(null)
          else setError(messageFor(failure))
        }
      } finally { if(active && current === version)setLoading(false) }
    }
    void load()
    const navigate = () => { setRoute(location.hash); void load() }
    const expired = () => { version++; setWorkspace(null); setError('로그인 시간이 지났어요. 다시 로그인해 주세요.') }
    window.addEventListener('hashchange',navigate)
    window.addEventListener('session-expired', expired)
    return () => { active=false; window.removeEventListener('hashchange',navigate); window.removeEventListener('session-expired',expired) }
  }, [])
  if (!apiBase) return <App />
  if (loading) return <main className="account-loading" role="status">보드를 여는 중…</main>
  if (!workspace) return <AuthForm key={error} initialError={error} onLogin={result=>{setError('');setWorkspace(result)}}/>
  const logout = async () => {
    await accountRequest('/auth/logout','POST')
    history.replaceState(null,'',location.pathname+location.search)
    setRoute(''); setError(''); setWorkspace(null)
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
